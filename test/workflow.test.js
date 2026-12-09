import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { digest, openDatabase } from '../db.js';
import { eventDefaults } from '../model.js';
import { buildServer } from '../server.js';

function visitor(base) {
  const jar = new Map();
  return async (path, data, { status = 200, json = false } = {}) => {
    const headers = {};
    if (jar.size) headers.Cookie = [...jar].map(([key, value]) => key + '=' + value).join('; ');
    if (json) headers.Accept = 'application/json';
    if (data) {
      const form = data instanceof FormData ? data : new URLSearchParams(data);
      if (!form.has('_csrf')) form.set('_csrf', jar.get('csrf') || '');
      data = form;
    }
    const response = await fetch(base + path, { method: data ? 'POST' : 'GET', headers, body: data, redirect: 'manual' });
    for (const raw of response.headers.getSetCookie()) {
      const [key, value] = raw.split(';')[0].split('=');
      if (value) jar.set(key, value);
      else jar.delete(key);
    }
    const body = await response.text();
    if (status !== null) assert.equal(response.status, status, body.slice(0, 400));
    return { response, body, location: response.headers.get('location') };
  };
}

function setupPayload(settings, overrides = {}) {
  return {
    name: 'Design & Code 2040', description: 'A welcoming campus meetup.', category: 'Technology',
    mode: 'In person', date: '2040-10-20', start: '10:00', end: '17:00',
    venue: 'Main auditorium', organizer: 'Design Society', contact: 'events@example.test',
    heading: 'Design together', introduction: 'A day of useful workshops.',
    highlights: 'Meet the speakers\nJoin a lab', color: '#5638da', font: 'Serif',
    sections: JSON.stringify([{ type: 'FAQs', title: 'What to bring?', body: 'A notebook.' }]),
    fields: JSON.stringify([
      ...settings.fields,
      { label: 'Mobile', type: 'tel', required: true },
      { label: 'Workshop choices', type: 'checkbox', required: true, options: 'Design\nCode' },
      { label: 'College', type: 'select', options: 'North\nSouth' },
      { label: 'Notes', type: 'textarea' }
    ]),
    tickets: JSON.stringify([{ ...settings.tickets[0], quantity: 2 }, { name: 'Student', quantity: 5 }]),
    limit: '3', opens: '2020-01-01T09:00', closes: '', ...overrides
  };
}

test('tenant-scoped event and registration lifecycle', async t => {
  const db = openDatabase(':memory:');
  const server = buildServer(db).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    db.close();
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const owner = visitor(base);
  const other = visitor(base);
  const guest = visitor(base);
  const signup = async (request, email) => {
    await request('/signup');
    await request('/signup', { name: 'Design Society', email, phone: '+91 90000 00000',
      password: 'sample-password-1', description: 'A campus society' }, { status: 303 });
  };
  await signup(owner, 'owner@example.test');
  await signup(other, 'other@example.test');
  assert.match((await owner('/dashboard')).body, /Upcoming events/);
  assert.match((await owner('/events/new')).body, /Landing page/);
  assert.match((await owner('/events/new?preview', setupPayload(eventDefaults()), { json: true })).body, /Design together/);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM events').get().count, 0);
  const created = await owner('/events/new', setupPayload(eventDefaults()), { json: true });
  const eventUrl = JSON.parse(created.body).location;
  const publicUrl = '/event/design-code-2040';
  await guest(publicUrl, null, { status: 404 });
  await other(eventUrl, null, { status: 404 });
  await other(eventUrl + '/preview', null, { status: 404 });
  await other(eventUrl + '/participants.csv', null, { status: 404 });
  await other(eventUrl + '/publish', {}, { status: 404 });
  await owner(eventUrl + '/publish', { _csrf: 'wrong' }, { status: 403 });
  await owner(eventUrl + '/publish', {}, { status: 303 });
  const publicPage = await guest(publicUrl);
  assert.match(publicPage.body, /What to bring\?/);

  function currentSettings() {
    return JSON.parse(db.prepare('SELECT settings FROM events WHERE id = 1').get().settings);
  }
  const settings = currentSettings();
  const field = label => 'field-' + settings.fields.find(item => item.label === label).id;
  function registration(name, ticket = 0) {
    return {
      ticket: settings.tickets[ticket].id,
      [field('Full name')]: name, [field('Email address')]: 'guest@example.test',
      [field('Mobile')]: '+91 91111 22222', [field('Workshop choices')]: 'Design',
      [field('College')]: 'North', [field('Notes')]: 'One, two\nThree'
    };
  }
  await guest(publicUrl + '/register', { ...registration('Invalid'), [field('Workshop choices')]: 'Other' }, { status: 422 });
  await guest(publicUrl + '/register', { ...registration('Invalid'), [field('Mobile')]: 'abc' }, { status: 422 });
  const confirmed = await guest(publicUrl + '/register', registration('=SUM(1,2)'), { status: 303 });
  assert.match((await guest(confirmed.location)).body, /Registration confirmed/);
  assert.equal(db.prepare('SELECT status FROM outbox').get().status, 'captured');
  const concurrent = await Promise.all([
    guest(publicUrl + '/register', registration('Second'), { status: null }),
    guest(publicUrl + '/register', registration('Third'), { status: null })
  ]);
  assert.deepEqual(concurrent.map(item => item.response.status).sort(), [303, 409]);
  await guest(publicUrl + '/register', registration('Student Name', 1), { status: 303 });
  await guest(publicUrl + '/register', registration('Over event limit', 1), { status: 409 });
  assert.match((await guest(publicUrl)).body, /All seats have been reserved/);

  const results = await owner(eventUrl + '?q=91111&ticket=' + settings.tickets[1].id);
  assert.match(results.body, /Student Name/);
  assert.doesNotMatch(results.body, /SUM\(1,2\)/);
  const exported = await owner(eventUrl + '/participants.csv');
  assert.match(exported.body, /"Workshop choices"/);
  assert.match(exported.body, /"'=SUM\(1,2\)"/);
  assert.match(exported.body, /"One, two\nThree"/);

  const changes = {
    revision: digest(JSON.stringify(settings)),
    fields: JSON.stringify(settings.fields.map(item => ({ ...item, options: item.options.join('\n') })).filter(item => item.label !== 'Notes')),
    tickets: JSON.stringify(settings.tickets),
    limit: '5'
  };
  await owner(eventUrl + '/edit', setupPayload(settings, { ...changes, limit: '2' }), { status: 422, json: true });
  await owner(eventUrl + '/edit', setupPayload(settings, changes), { json: true });
  await owner(eventUrl + '/edit', setupPayload(settings, changes), { status: 409, json: true });
  assert.match((await owner(eventUrl + '/participants.csv')).body, /"Notes"/);
  await owner(eventUrl + '/close', {}, { status: 303 });
  await guest(publicUrl + '/register', registration('Closed', 1), { status: 409 });
  await owner(eventUrl + '/reopen', {}, { status: 303 });
  const revised = currentSettings();
  await owner(eventUrl + '/edit', setupPayload(revised, {
    ...changes, revision: digest(JSON.stringify(revised)), closes: '2020-01-02T17:00'
  }), { json: true });
  assert.match((await guest(publicUrl)).body, /Registration has ended/);
  await owner(eventUrl + '/unpublish', {}, { status: 303 });
  await guest(publicUrl, null, { status: 404 });
  await owner(eventUrl + '/delete', {}, { status: 303 });
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM registrations').get().count, 0);
  await owner('/logout', {}, { status: 303 });
  await owner('/dashboard', null, { status: 303 });
  await owner('/login');
  await owner('/login', { email: 'owner@example.test', password: 'sample-password-1' }, { status: 303 });
});
