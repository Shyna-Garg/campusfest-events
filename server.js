import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { checkPassword, digest, hashPassword, openDatabase, token, transaction } from './db.js';
import { clean, emailPattern, eventDefaults, eventInput, image, InputError, inventory, participantInput, phonePattern, regulation, toInstant, validDate } from './model.js';
import { auth, confirmation, dashboard, editor, esc, home, landing, layout, manage } from './views.js';

const assets = new Map([
  ['/assets/style.css', ['text/css; charset=utf-8', readFileSync(new URL('./public/style.css', import.meta.url))]],
  ['/assets/app.js', ['text/javascript; charset=utf-8', readFileSync(new URL('./public/app.js', import.meta.url))]]
]);
const sessionSeconds = 7 * 24 * 3600;
const bodyLimit = 12 * 1024 * 1024;
const renderEvent = row => row && { ...row, settings: JSON.parse(row.settings) };

function respond(res, status, body, type = 'text/html; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type });
  res.end(body);
}

function redirect(res, location) {
  res.writeHead(303, { Location: location });
  res.end();
}

function cookie(res, key, value, seconds) {
  const secure = process.env.SECURE_COOKIES === 'true' ? '; Secure' : '';
  res.appendHeader('Set-Cookie', `${key}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Lax${secure}`);
}

async function parseForm(req) {
  if (Number(req.headers['content-length']) > bodyLimit) throw new InputError('Total upload size exceeds 12 MB.', 413);
  const chunks = [];
  let size = 0;
  // Preserve the socket long enough to return a 413 for streamed bodies.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > bodyLimit) {
      req.resume();
      throw new InputError('Total upload size exceeds 12 MB.', 413);
    }
    chunks.push(chunk);
  }
  try {
    return await new Response(Buffer.concat(chunks), { headers: { 'Content-Type': req.headers['content-type'] || '' } }).formData();
  } catch {
    throw new InputError('The form submission could not be read.', 400);
  }
}

function publicSlug(name, db) {
  const base = name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 65).replace(/-$/, '') || 'event';
  let slug = base;
  let serial = 2;
  while (db.prepare('SELECT 1 FROM events WHERE slug = ?').get(slug)) slug = base + '-' + serial++;
  return slug;
}

function filterRows(db, eventId, query) {
  const filters = {
    q: (query.get('q') || '').trim().slice(0, 150),
    ticket: /^[a-f0-9-]{36}$/.test(query.get('ticket')) ? query.get('ticket') : '',
    date: validDate(query.get('date') || '') ? query.get('date') : ''
  };
  const args = [eventId];
  let sql = 'SELECT * FROM registrations WHERE event_id = ?';
  if (filters.q) {
    sql += ' AND (instr(lower(name), lower(?)) OR instr(lower(email), lower(?)) OR instr(phone, ?))';
    args.push(filters.q, filters.q, filters.q);
  }
  if (filters.ticket) {
    sql += ' AND ticket_id = ?';
    args.push(filters.ticket);
  }
  if (filters.date) {
    const start = toInstant(filters.date + 'T00:00');
    sql += ' AND created_at >= ? AND created_at < ?';
    args.push(start.toISOString(), new Date(+start + 86400000).toISOString());
  }
  return { filters, rows: db.prepare(sql + ' ORDER BY created_at DESC, id').all(...args) };
}

function csv(rows, fields) {
  const columns = new Map(fields.map(field => [field.id, field.label]));
  for (const row of rows) {
    for (const answer of JSON.parse(row.answers)) {
      if (!columns.has(answer.id)) columns.set(answer.id, answer.label);
    }
  }
  const quote = value => {
    let result = Array.isArray(value) ? value.join(', ') : String(value ?? '');
    if (/^\s*[=+\-@]|^[\t\r\n]/.test(result)) result = "'" + result;
    return '"' + result.replaceAll('"', '""') + '"';
  };
  const ids = [...columns.keys()];
  const header = ['Registration ID', 'Ticket', 'Registered at (UTC)', ...columns.values()];
  const body = rows.map(row => {
    const answers = new Map(JSON.parse(row.answers).map(answer => [answer.id, answer.value]));
    return [row.id, row.ticket_name, row.created_at, ...ids.map(id => answers.get(id))];
  });
  return '\ufeff' + [header, ...body].map(row => row.map(quote).join(',')).join('\r\n') + '\r\n';
}

async function deliverMail(db, id) {
  if (!process.env.RESEND_API_KEY || !process.env.MAIL_FROM) return;
  const mail = db.prepare('SELECT * FROM outbox WHERE registration_id = ?').get(id);
  if (!mail) return;
  let status = 'failed';
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + process.env.RESEND_API_KEY,
        'Content-Type': 'application/json',
        'Idempotency-Key': 'registration-' + id
      },
      body: JSON.stringify({ from: process.env.MAIL_FROM, to: [mail.recipient], subject: mail.subject, text: mail.body }),
      signal: AbortSignal.timeout(7000)
    });
    if (response.ok) status = 'sent';
  } catch {
    // Registration is already committed. Keep the captured confirmation for inspection.
  }
  db.prepare('UPDATE outbox SET status = ? WHERE registration_id = ?').run(status, id);
}

export function buildServer(db) {
  const server = createServer(async (req, res) => {
    const method = req.method;
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    const json = req.headers.accept === 'application/json';
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; form-action 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'self'");
    res.setHeader('Cache-Control', 'no-store');

    if (method === 'GET' && assets.has(path)) {
      const [type, content] = assets.get(path);
      return respond(res, 200, content, type);
    }

    const cookies = new Map((req.headers.cookie || '').split(';').map(part => part.trim().split('=')));
    const session = cookies.get('session');
    const org = session && db.prepare(`
      SELECT o.id, o.name, o.logo FROM sessions s JOIN organizations o ON o.id = s.organization_id
      WHERE s.token_hash = ? AND s.expires_at > ?
    `).get(digest(session), Date.now());
    let csrf = cookies.get('csrf');
    const page = (status, title, content, publicPage = false) => respond(res, status, layout(title, content, { org, csrf, publicPage }));
    const fail = (status, message) => {
      if (json) return respond(res, status, JSON.stringify({ error: message }), 'application/json; charset=utf-8');
      return page(status, 'Request could not be completed', `<section class="panel auth"><h1>Request could not be completed</h1><p>${esc(message)}</p><a href="${org ? '/dashboard' : '/'}">Return to ${org ? 'dashboard' : 'home'}</a></section>`);
    };
    const success = location => {
      if (json) return respond(res, 200, JSON.stringify({ location }), 'application/json; charset=utf-8');
      return redirect(res, location);
    };

    try {
      if (method !== 'GET' && method !== 'POST') return fail(405, 'This method is unavailable.');
      if (!/^[A-Za-z0-9_-]{43}$/.test(csrf || '')) {
        csrf = token();
        cookie(res, 'csrf', csrf, sessionSeconds);
      }
      let form;
      if (method === 'POST') {
        if (['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])) throw new InputError('Submit this form from CampusFest.', 403);
        form = await parseForm(req);
        if (form.get('_csrf') !== csrf) throw new InputError('This form has expired. Reload it and try again.', 403);
      }
      if (method === 'GET' && path === '/') return page(200, 'Event registration', home());

      if (path === '/login' || path === '/signup') {
        if (org) return redirect(res, '/dashboard');
        const signup = path === '/signup';
        const title = signup ? 'Create an organization' : 'Sign in';
        if (method === 'GET') return page(200, title, auth(signup, csrf));
        try {
          const email = clean(form.get('email'), 'Email address', 254, true).toLowerCase();
          const password = form.get('password');
          if (!emailPattern.test(email)) throw new InputError('Enter a valid email address.');
          if (typeof password !== 'string' || !password.length || password.length > 128) {
            throw new InputError('Enter a password of at most 128 characters.');
          }
          let account = db.prepare('SELECT id, password_hash FROM organizations WHERE email = ?').get(email);
          if (signup) {
            if (account) throw new InputError('This email already has an account. Sign in instead.', 409);
            if (password.length < 10) throw new InputError('Use at least 10 characters in your password.');
            const name = clean(form.get('name'), 'Organization name', 100, true);
            const phone = clean(form.get('phone'), 'Phone number', 21, true);
            if (!phonePattern.test(phone)) throw new InputError('Enter a valid phone number.');
            const description = clean(form.get('description'), 'Organization description', 1000, true);
            const logo = await image(form.get('logo'), 'Organization logo');
            account = db.prepare(`
              INSERT INTO organizations (name, email, phone, description, logo, password_hash)
              VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(email) DO NOTHING RETURNING id
            `).get(name, email, phone, description, logo, hashPassword(password));
            if (!account) throw new InputError('This email already has an account. Sign in instead.', 409);
          } else {
            const valid = checkPassword(password, account?.password_hash ?? dummyPasswordHash);
            if (!account || !valid) throw new InputError('Email or password is incorrect.', 401);
          }
          db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
          const sessionToken = token();
          db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(digest(sessionToken), account.id, Date.now() + sessionSeconds * 1000);
          cookie(res, 'session', sessionToken, sessionSeconds);
          cookie(res, 'csrf', token(), sessionSeconds);
          return redirect(res, '/dashboard');
        } catch (error) {
          if (!(error instanceof InputError)) throw error;
          return page(error.status, title, auth(signup, csrf, error.message, form));
        }
      }

      if (method === 'POST' && path === '/logout') {
        if (session) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(digest(session));
        cookie(res, 'session', '', 0);
        cookie(res, 'csrf', '', 0);
        return redirect(res, '/');
      }

      const publicMatch = path.match(/^\/event\/([a-z0-9-]+)(?:\/(register|confirmation\/([a-f0-9-]{36})))?$/);
      if (publicMatch) {
        const [, slug, action, id] = publicMatch;
        const find = () => renderEvent(db.prepare('SELECT * FROM events WHERE slug = ? AND status = ?').get(slug, 'published'));
        const event = find();
        if (!event) return fail(404, 'This event page is unavailable.');
        if (!action && method === 'GET') {
          const stock = inventory(db, event);
          return page(200, event.settings.name, landing(event, stock, csrf, { blocked: regulation(event, stock) }), true);
        }
        if (id && method === 'GET') {
          const row = db.prepare('SELECT id, ticket_name FROM registrations WHERE id = ? AND event_id = ?').get(id, event.id);
          if (!row) return fail(404, 'This confirmation is unavailable.');
          return page(200, 'Registration confirmed', confirmation(event, row), true);
        }
        if (action === 'register' && method === 'POST') {
          try {
            const registrationId = transaction(db, () => {
              const current = find();
              if (!current) throw new InputError('This event page is unavailable.', 404);
              const stock = inventory(db, current);
              const blocked = regulation(current, stock);
              if (blocked) throw new InputError(blocked, 409);
              const ticket = stock.tickets.find(item => item.id === form.get('ticket'));
              if (!ticket?.remaining) throw new InputError('Choose an available ticket category.', 409);
              const person = participantInput(form, current.settings.fields);
              const id = randomUUID();
              db.prepare(`
                INSERT INTO registrations (id,event_id,ticket_id,ticket_name,name,email,phone,answers,created_at)
                VALUES (?,?,?,?,?,?,?,?,?)
              `).run(id, current.id, ticket.id, ticket.name, person.name, person.email, person.phone, JSON.stringify(person.answers), new Date().toISOString());
              db.prepare('INSERT INTO outbox (registration_id,recipient,subject,body) VALUES (?,?,?,?)')
                .run(id, person.email, 'Registration confirmed: ' + current.settings.name,
                  `Hello ${person.name},\n\nYour registration for ${current.settings.name} is confirmed.\nTicket: ${ticket.name}\nRegistration ID: ${id}\n\n${current.settings.date} at ${current.settings.start} IST\n${current.settings.venue}`);
              return id;
            });
            void deliverMail(db, registrationId).catch(error => console.error('Mail status update failed:', error.message));
            return redirect(res, '/event/' + slug + '/confirmation/' + registrationId);
          } catch (error) {
            if (!(error instanceof InputError)) throw error;
            const current = find();
            if (!current) return fail(404, 'This event page is unavailable.');
            const stock = inventory(db, current);
            return page(error.status, current.settings.name, landing(current, stock, csrf, { blocked: regulation(current, stock), error: error.message, form }), true);
          }
        }
        return fail(405, 'This method is unavailable.');
      }

      if (path === '/dashboard' || path.startsWith('/events/')) {
        if (!org) return json ? fail(401, 'Sign in to continue.') : redirect(res, '/login');
      }
      if (method === 'GET' && path === '/dashboard') {
        const events = db.prepare(`
          SELECT e.*, (SELECT COUNT(*) FROM registrations r WHERE r.event_id = e.id) AS registrations
          FROM events e WHERE organization_id = ? ORDER BY json_extract(settings, '$.date'), id DESC
        `).all(org.id).map(renderEvent);
        const recent = db.prepare(`
          SELECT r.name, r.created_at, r.event_id, json_extract(e.settings, '$.name') AS event_name
          FROM registrations r JOIN events e ON e.id = r.event_id
          WHERE e.organization_id = ? ORDER BY r.created_at DESC LIMIT 8
        `).all(org.id);
        return page(200, 'Dashboard', dashboard(events, recent, org));
      }

      const match = path.match(/^\/events\/(new|[1-9][0-9]*)(?:\/(edit|preview|participants\.csv|publish|unpublish|close|reopen|cancel|delete))?$/);
      if (!match) return fail(404, 'This page could not be found.');
      const [, key, action] = match;
      const isNew = key === 'new';
      const owned = () => renderEvent(db.prepare('SELECT * FROM events WHERE id = ? AND organization_id = ?').get(key, org.id));
      const event = isNew ? null : owned();
      if ((!isNew && !event) || (isNew && action)) return fail(404, 'This event could not be found.');
      const settings = event?.settings || { ...eventDefaults(), organizer: org.name };
      if (method === 'GET') {
        if (isNew || action === 'edit') return page(200, isNew ? 'Create event' : 'Edit event', editor(event, settings, csrf));
        const stock = inventory(db, event);
        if (action === 'preview') return page(200, 'Preview: ' + settings.name, landing(event, stock, csrf, { preview: true }), true);
        const { rows, filters } = filterRows(db, event.id, url.searchParams);
        if (!action) return page(200, settings.name, manage(event, stock, rows, filters, csrf));
        if (action === 'participants.csv') {
          res.setHeader('Content-Disposition', 'attachment; filename="' + event.slug + '-participants.csv"');
          return respond(res, 200, csv(rows, settings.fields), 'text/csv; charset=utf-8');
        }
        return fail(405, 'Use the event dashboard to make changes.');
      }

      if (isNew || action === 'edit') {
        const next = await eventInput(form, settings);
        const stock = event ? inventory(db, event) : inventory(db, { id: -1, settings: next });
        if (url.searchParams.has('preview')) {
          const previewEvent = { slug: 'preview', settings: next };
          const remaining = Math.max(0, next.limit - stock.total);
          const tickets = next.tickets.map(ticket => ({
            ...ticket, remaining: Math.min(remaining, Math.max(0, ticket.quantity - (stock.tickets.find(item => item.id === ticket.id)?.sold || 0)))
          }));
          return page(200, 'Preview: ' + next.name, landing(previewEvent, {
            remaining: Math.min(remaining, tickets.reduce((sum, ticket) => sum + ticket.remaining, 0)), tickets
          }, csrf, { preview: true }), true);
        }
        const target = transaction(db, () => {
          if (isNew) {
            const { lastInsertRowid } = db.prepare('INSERT INTO events (organization_id,slug,settings) VALUES (?,?,?)')
              .run(org.id, publicSlug(next.name, db), JSON.stringify(next));
            return lastInsertRowid;
          }
          const current = owned();
          if (!current) throw new InputError('This event could not be found.', 404);
          if (JSON.stringify(current.settings) !== JSON.stringify(settings) || form.get('revision') !== digest(JSON.stringify(settings))) {
            throw new InputError('This event was edited elsewhere. Reload before making changes.', 409);
          }
          const currentStock = inventory(db, current);
          if (next.limit < currentStock.total) throw new InputError('Event capacity cannot be lower than confirmed registrations.');
          for (const ticket of currentStock.tickets.filter(item => item.sold)) {
            const replacement = next.tickets.find(item => item.id === ticket.id);
            if (!replacement || replacement.quantity < ticket.sold) {
              throw new InputError('Keep sold ticket categories and set quantities at or above their registration counts.');
            }
          }
          db.prepare('UPDATE events SET settings = ? WHERE id = ? AND organization_id = ?').run(JSON.stringify(next), event.id, org.id);
          return event.id;
        });
        return success('/events/' + target);
      }

      if (action === 'delete') {
        db.prepare('DELETE FROM events WHERE id = ? AND organization_id = ?').run(event.id, org.id);
        return redirect(res, '/dashboard');
      }
      const updates = new Map([
        ['publish', ["status = 'published'", '']],
        ['unpublish', ["status = 'draft'", " AND status = 'published'"]],
        ['cancel', ["status = 'cancelled', closed = 1", '']],
        ['close', ['closed = 1', " AND status = 'published'"]],
        ['reopen', ['closed = 0', " AND status = 'published'"]]
      ]);
      if (!updates.has(action)) return fail(405, 'This event action is unavailable.');
      const [update, condition] = updates.get(action);
      db.prepare('UPDATE events SET ' + update + ' WHERE id = ? AND organization_id = ?' + condition).run(event.id, org.id);
      return redirect(res, '/events/' + event.id);
    } catch (error) {
      if (error instanceof InputError) return fail(error.status, error.message);
      console.error(error);
      if (!res.headersSent) return fail(500, 'Something went wrong. Please try again.');
      res.end();
    }
  });
  server.requestTimeout = 30000;
  return server;
}

const dummyPasswordHash = hashPassword(token());

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = openDatabase(process.env.DATABASE_PATH || 'data/campusfest.sqlite');
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '127.0.0.1';
  buildServer(db).listen(port, host, () => console.log('CampusFest listening on ' + host + ':' + port));
}
