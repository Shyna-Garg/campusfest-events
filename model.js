import { randomUUID } from 'node:crypto';

export const fieldTypes = ['text', 'textarea', 'email', 'tel', 'number', 'select', 'radio', 'checkbox', 'date'];
export const optionTypes = ['select', 'radio', 'checkbox'];
export const sectionTypes = ['About the Event', 'Event Schedule', 'Speakers / Guests', 'Sponsors', 'Venue Details', 'FAQs', 'Contact Information'];
export const fonts = ['System', 'Serif', 'Mono'];
export const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const phonePattern = /^\+?[0-9][0-9 ().-]{5,19}$/;
export const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
const datetimePattern = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/;

export class InputError extends Error {
  constructor(message, status = 422) {
    super(message);
    this.status = status;
  }
}

export function clean(value, label, max, required = false) {
  const result = typeof value === 'string' ? value.trim() : '';
  if (required && !result) throw new InputError(label + ' is required.');
  if (result.length > max) throw new InputError(label + ' must be at most ' + max + ' characters.');
  return result;
}

export function quantity(value, label) {
  const count = Number(value);
  if (!Number.isSafeInteger(count) || count < 1 || count > 1000000) {
    throw new InputError(label + ' must be a whole number from 1 to 1,000,000.');
  }
  return count;
}

export function validDate(value) {
  if (!datePattern.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === value;
}

export const toInstant = value => new Date(value + '+05:30');

export function eventDefaults() {
  return {
    name: '', description: '', category: '', date: '', start: '', end: '', venue: '',
    mode: 'In person', organizer: '', contact: '', banner: '', logo: '',
    heading: '', introduction: '', highlights: '', color: '#593bee', font: 'System',
    sections: [],
    fields: [
      { id: '00000000-0000-4000-8000-000000000001', label: 'Full name', type: 'text', required: true, options: [], identity: 'name' },
      { id: '00000000-0000-4000-8000-000000000002', label: 'Email address', type: 'email', required: true, options: [], identity: 'email' }
    ],
    tickets: [{ id: randomUUID(), name: 'General admission', quantity: 100 }],
    limit: 100, opens: '', closes: ''
  };
}

export async function image(file, label, previous = '') {
  if (!file?.size) return previous;
  if (file.size > 1500000) throw new InputError(label + ' must be smaller than 1.5 MB.');
  const buffer = Buffer.from(await file.arrayBuffer());
  const signatures = {
    'image/png': buffer.subarray(0, 8).toString('hex') === '89504e470d0a1a0a',
    'image/jpeg': buffer.subarray(0, 3).toString('hex') === 'ffd8ff',
    'image/webp': buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP'
  };
  if (!Object.hasOwn(signatures, file.type) || !signatures[file.type]) {
    throw new InputError(label + ' must be a PNG, JPEG or WebP image.');
  }
  return 'data:' + file.type + ';base64,' + buffer.toString('base64');
}

function rows(value, label, max) {
  let result;
  try {
    result = JSON.parse(value || '[]');
  } catch {
    throw new InputError(label + ' could not be read.');
  }
  if (!Array.isArray(result) || result.length > max || result.some(row => !row || typeof row !== 'object')) {
    throw new InputError(label + ' allows at most ' + max + ' items.');
  }
  return result;
}

function stableId(value, used) {
  const id = /^[a-f0-9-]{36}$/.test(value) ? value : randomUUID();
  if (used.has(id)) throw new InputError('A builder item was duplicated. Reload and try again.');
  used.add(id);
  return id;
}

export async function eventInput(form, previous) {
  const get = (name, label, max, required) => clean(form.get(name), label, max, required);
  const date = get('date', 'Event date', 10, true);
  const start = get('start', 'Start time', 5, true);
  const end = get('end', 'End time', 5, true);
  if (!validDate(date) || !timePattern.test(start) || !timePattern.test(end) || start >= end) {
    throw new InputError('Use a valid event date and an end time after its start time.');
  }
  const opens = get('opens', 'Registration start', 16);
  const closes = get('closes', 'Registration end', 16);
  for (const value of [opens, closes]) {
    if (value && (!datetimePattern.test(value) || !validDate(value.slice(0, 10)))) {
      throw new InputError('Use valid registration dates.');
    }
  }
  if (opens && closes && opens >= closes) throw new InputError('Registration must close after it opens.');

  const sectionIds = new Set();
  const sectionRows = rows(form.get('sections'), 'Landing sections', 20);
  const sections = await Promise.all(sectionRows.map(async (row, index) => {
    const original = previous.sections.find(item => item.id === row.id);
    const picture = row.removeImage ? '' : original?.image;
    return {
      id: stableId(row.id, sectionIds),
      type: sectionTypes.includes(row.type) ? row.type : sectionTypes[0],
      title: clean(row.title, 'Section heading', 100, true),
      body: clean(row.body, 'Section content', 3000),
      image: await image(form.get('section-image-' + index), 'Section image', picture)
    };
  }));
  const fieldIds = new Set();
  const fields = rows(form.get('fields'), 'Registration fields', 30).map(row => {
    const id = stableId(row.id, fieldIds);
    const identity = previous.fields.find(field => field.id === id)?.identity;
    const type = identity ? (identity === 'email' ? 'email' : 'text') : row.type;
    if (!fieldTypes.includes(type)) throw new InputError('Choose a supported field type.');
    const options = optionTypes.includes(type)
      ? [...new Set(clean(row.options, 'Field options', 1000).split('\n').map(item => item.trim()).filter(Boolean))]
      : [];
    if (optionTypes.includes(type) && (!options.length || options.length > 30 || options.some(item => item.length > 100))) {
      throw new InputError('Choice fields need 1 to 30 options of up to 100 characters each.');
    }
    return { id, label: clean(row.label, 'Field label', 100, true), type, required: !!identity || row.required === true, options, identity };
  });
  if (!fields.some(field => field.identity === 'name') || !fields.some(field => field.identity === 'email')) {
    throw new InputError('Full name and email fields are required for registration and confirmation.');
  }

  const ticketIds = new Set();
  const tickets = rows(form.get('tickets'), 'Ticket categories', 20).map(row => ({
    id: stableId(row.id, ticketIds), name: clean(row.name, 'Ticket name', 100, true),
    quantity: quantity(row.quantity, 'Ticket quantity')
  }));
  if (!tickets.length) throw new InputError('Add at least one ticket category.');
  if (new Set(tickets.map(ticket => ticket.name.toLowerCase())).size !== tickets.length) {
    throw new InputError('Ticket category names must be different.');
  }

  const color = get('color', 'Accent color', 7);
  const font = get('font', 'Font', 15);
  const mode = get('mode', 'Event format', 20);
  if (!/^#[0-9a-f]{6}$/i.test(color) || !fonts.includes(font) || !['Online', 'In person'].includes(mode)) {
    throw new InputError('Choose a valid accent color, font and event format.');
  }
  return {
    name: get('name', 'Event name', 100, true), description: get('description', 'Description', 3000, true),
    category: get('category', 'Category', 60, true), date, start, end,
    venue: get('venue', 'Venue or online platform', 180, true), mode,
    organizer: get('organizer', 'Organizer', 100, true), contact: get('contact', 'Contact', 140, true),
    banner: await image(form.get('banner'), 'Banner', form.has('removeBanner') ? '' : previous.banner),
    logo: await image(form.get('logo'), 'Logo', form.has('removeLogo') ? '' : previous.logo),
    heading: get('heading', 'Page heading', 140), introduction: get('introduction', 'Introduction', 3000),
    highlights: get('highlights', 'Highlights', 1000), color, font, sections, fields, tickets,
    limit: quantity(form.get('limit'), 'Event capacity'), opens, closes
  };
}

export function inventory(db, event) {
  const counts = new Map(db.prepare('SELECT ticket_id, COUNT(*) AS count FROM registrations WHERE event_id = ? GROUP BY ticket_id')
    .all(event.id).map(row => [row.ticket_id, row.count]));
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  const remaining = Math.max(0, event.settings.limit - total);
  const tickets = event.settings.tickets.map(ticket => {
    const sold = counts.get(ticket.id) || 0;
    return { ...ticket, sold, remaining: Math.min(remaining, Math.max(0, ticket.quantity - sold)) };
  });
  return { total, remaining: Math.min(remaining, tickets.reduce((sum, ticket) => sum + ticket.remaining, 0)), tickets };
}

export function regulation(event, stock, now = new Date()) {
  const { opens, closes, date, end } = event.settings;
  if (event.status !== 'published' || event.closed) return 'Registration is closed.';
  if (opens && now < toInstant(opens)) return 'Registration has not opened yet.';
  if (now >= toInstant(closes || date + 'T' + end)) return 'Registration has ended.';
  if (!stock.remaining) return 'All seats have been reserved.';
  return '';
}

export function participantInput(form, fields) {
  const answers = [];
  const identity = { name: '', email: '', phone: '' };
  for (const field of fields) {
    const values = form.getAll('field-' + field.id).map(value => clean(value, field.label, 3000)).filter(Boolean);
    const value = field.type === 'checkbox' ? [...new Set(values)] : values[0] || '';
    if (!value.length && field.required) throw new InputError(field.label + ' is required.');
    if (value.length) {
      if (optionTypes.includes(field.type) && values.some(option => !field.options.includes(option))) {
        throw new InputError('Choose a valid option for ' + field.label + '.');
      }
      if (field.type === 'email' && (value.length > 254 || !emailPattern.test(value))) throw new InputError('Enter a valid email address.');
      if (field.type === 'tel' && !phonePattern.test(value)) throw new InputError('Enter a valid phone number.');
      if (field.type === 'number' && !Number.isFinite(Number(value))) throw new InputError(field.label + ' must be a number.');
      if (field.type === 'date' && !validDate(value)) throw new InputError(field.label + ' must be a valid date.');
      if (field.type === 'tel' && !identity.phone) identity.phone = value;
    }
    if (field.identity) identity[field.identity] = value;
    answers.push({ id: field.id, label: field.label, value });
  }
  return { ...identity, email: identity.email.toLowerCase(), answers };
}
