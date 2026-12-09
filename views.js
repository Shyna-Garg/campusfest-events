import { digest } from './db.js';
import { fieldTypes, fonts, optionTypes, sectionTypes, toInstant } from './model.js';

export const esc = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[character]);

const formatDate = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });
const plural = count => count === 1 ? 'seat' : 'seats';
const checked = value => value ? ' checked' : '';
const required = value => value ? ' required' : '';
const csrfInput = csrf => `<input type="hidden" name="_csrf" value="${esc(csrf)}">`;
const photo = (source, className, alt = '') => source ? `<img class="${className}" src="${esc(source)}" alt="${esc(alt)}">` : '';
const badge = (label, status = '') => `<span class="badge ${esc(status)}">${esc(label)}</span>`;

export function layout(title, content, { org, csrf, publicPage = false } = {}) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)} · CampusFest</title><link rel="stylesheet" href="/assets/style.css"><script src="/assets/app.js" defer></script></head><body>
    <header class="topbar"><nav class="wrap nav" aria-label="Main navigation">
      <a class="brand" href="${org && !publicPage ? '/dashboard' : '/'}"><span class="brand-icon" aria-hidden="true">✧</span> CampusFest</a>
      ${publicPage ? '' : org ? `<div class="nav-links">${photo(org.logo, 'avatar')}<span class="account">${esc(org.name)}</span><a href="/dashboard">Dashboard</a><form method="post" action="/logout">${csrfInput(csrf)}<button class="plain">Sign out</button></form></div>` :
        '<div class="nav-links"><a href="/login">Sign in</a><a class="button small" href="/signup">Create account</a></div>'}
    </nav></header>
    <main class="wrap">${content}</main>
    <footer class="wrap footer"><a href="/">CampusFest</a><span>Event registration platform</span></footer>
  </body></html>`;
}

export function home() {
  return `<section class="home-hero"><div><h1>Bring people together.</h1>
  <p class="lede">Build an event page, open registration and manage every guest from one dashboard.</p>
  <div class="actions"><a class="button" href="/signup">Create an organization</a><a class="button secondary" href="/login">Sign in</a></div></div>
  <div class="hero-art" aria-hidden="true"><span>✧</span><span>✦</span><span>✧</span></div></section>
  <div class="grid three"><article class="panel"><h2>Build your page</h2><p>Arrange sections and customize the look of your public event page.</p></article>
  <article class="panel"><h2>Open registration</h2><p>Collect the details you need and set limits for each free ticket category.</p></article>
  <article class="panel"><h2>Manage your guest list</h2><p>Track capacity, find participants and export registrations.</p></article></div>`;
}

function input(name, label, value = '', { type = 'text', max, needed = false, more = '' } = {}) {
  return `<label>${esc(label)}<input name="${name}" type="${type}" value="${esc(value)}"${required(needed)}${max ? ' maxlength="' + max + '"' : ''} ${more}></label>`;
}

function area(name, label, value = '', needed = false, max = 3000) {
  return `<label>${esc(label)}<textarea name="${name}" maxlength="${max}"${required(needed)}>${esc(value)}</textarea></label>`;
}

function options(values, value) {
  return values.map(item => `<option${item === value ? ' selected' : ''}>${esc(item)}</option>`).join('');
}

function select(name, label, values, value) {
  return `<label>${esc(label)}<select name="${name}">${options(values, value)}</select></label>`;
}

function fileInput(name, label, current, removeName) {
  return `<div>${photo(current, 'thumbnail')}${input(name, label, '', { type: 'file', more: 'accept="image/png,image/jpeg,image/webp"' })}
    ${current && removeName ? `<label class="check"><input type="checkbox" name="${removeName}"> Remove current image</label>` : ''}</div>`;
}

const errorNotice = error => error ? `<p class="notice error" role="alert">${esc(error)}</p>` : '';

export function auth(signup, csrf, error, form) {
  const name = signup ? 'Create your organization' : 'Sign in';
  const value = key => form?.get(key) || '';
  return `<section class="panel auth"><h1>${name}</h1>${errorNotice(error)}
    <form method="post" action="${signup ? '/signup' : '/login'}" enctype="multipart/form-data" class="stack">${csrfInput(csrf)}
    ${signup ? input('name', 'Organization name', value('name'), { needed: true, max: 100 }) : ''}
    ${input('email', 'Email address', value('email'), { type: 'email', needed: true, max: 254, more: 'autocomplete="username"' })}
    ${signup ? input('phone', 'Phone number', value('phone'), { type: 'tel', needed: true, max: 21 }) : ''}
    ${input('password', 'Password', '', { type: 'password', needed: true, max: 128, more: signup ? 'minlength="10" autocomplete="new-password"' : 'autocomplete="current-password"' })}
    ${signup ? area('description', 'Organization description', value('description'), true, 1000) + fileInput('logo', 'Organization logo (optional)') : ''}
    <button class="button">${name}</button></form>
    <p>${signup ? 'Already have an account? <a href="/login">Sign in</a>' : 'New to CampusFest? <a href="/signup">Create an account</a>'}</p></section>`;
}

function eventList(events, text) {
  if (!events.length) return `<p class="empty">${text}</p>`;
  return events.map(event => `<article class="event-row"><div>
    <a class="row-title" href="/events/${event.id}">${esc(event.settings.name)}</a>
    <div class="muted">${formatDate.format(toInstant(event.settings.date + 'T' + event.settings.start))} · ${esc(event.settings.mode)}</div></div>
    <div class="row-meta">${badge(event.status, event.status)}<span>${event.registrations} registered</span></div></article>`).join('');
}

export function dashboard(events, recent, org) {
  const now = new Date();
  const upcoming = events.filter(event => event.status !== 'cancelled' && now < toInstant(event.settings.date + 'T' + event.settings.end));
  const past = events.filter(event => !upcoming.includes(event));
  return `<div class="page-head"><div><h1>Events dashboard</h1><p class="lede">${esc(org.name)}</p></div><a class="button" href="/events/new">+ Create event</a></div>
    <div class="grid three metrics">${[
      ['Total events', events.length],
      ['Active events', upcoming.filter(event => event.status === 'published').length],
      ['Total registrations', events.reduce((sum, event) => sum + event.registrations, 0)]
    ].map(([label, value]) => `<div class="panel stat"><span>${label}</span><strong>${value}</strong></div>`).join('')}</div>
    <div class="grid dashboard-grid"><section class="panel"><h2>Upcoming events</h2>${eventList(upcoming, 'Upcoming events will appear here.')}
    <h2 class="space-top">Past and cancelled events</h2>${eventList(past, 'No past or cancelled events.')}</section>
    <section class="panel"><h2>Recent registrations</h2>${recent.length ? recent.map(row => `<article class="event-row"><div><strong>${esc(row.name)}</strong><div class="muted"><a href="/events/${row.event_id}">${esc(row.event_name)}</a></div></div><span class="muted">${formatDate.format(new Date(row.created_at))}</span></article>`).join('') : '<p class="empty">No one has registered yet.</p>'}</section></div>`;
}

const steps = ['Event details', 'Landing page', 'Registration form', 'Tickets'];

export function editor(event, settings, csrf) {
  const action = event ? '/events/' + event.id + '/edit' : '/events/new';
  const { fields, tickets } = settings;
  const sections = settings.sections.map(({ image, ...section }) => ({ ...section, image }));
  return `<div class="page-head"><div><a class="back" href="${event ? '/events/' + event.id : '/dashboard'}">← ${event ? 'Event overview' : 'Dashboard'}</a>
    <h1>${event ? 'Edit event' : 'Create an event'}</h1><p class="lede">Dates and times use India Standard Time.</p></div></div>
    <noscript><p class="notice error">Enable JavaScript to use the event editor.</p></noscript>
    <form id="event-editor" data-endpoint="${action}" method="post" action="${action}" enctype="multipart/form-data">
      ${csrfInput(csrf)}
      ${event ? `<input type="hidden" name="revision" value="${digest(JSON.stringify(settings))}">` : ''}
      <div class="stepper" role="group" aria-label="Event setup steps">${steps.map((step, index) => `<button type="button" data-step="${index}"${index ? '' : ' aria-current="step"'}>${esc(step)}</button>`).join('')}</div>
      <p id="editor-error" role="alert" class="notice error" hidden></p>
      <section class="panel stack" data-pane><h2>Event details</h2>
        ${input('name', 'Event name', settings.name, { needed: true, max: 100 })}${area('description', 'Description', settings.description, true)}
        <div class="grid two">${input('category', 'Category', settings.category, { needed: true, max: 60 })}
        ${select('mode', 'Format', ['In person', 'Online'], settings.mode)}</div>
        <div class="grid three">${input('date', 'Event date', settings.date, { type: 'date', needed: true })}
        ${input('start', 'Start time', settings.start, { type: 'time', needed: true })}
        ${input('end', 'End time', settings.end, { type: 'time', needed: true })}</div>
        ${input('venue', 'Venue or online platform', settings.venue, { needed: true, max: 180 })}
        <div class="grid two">${input('organizer', 'Organizer name', settings.organizer, { needed: true, max: 100 })}
        ${input('contact', 'Public contact information', settings.contact, { needed: true, max: 140 })}</div>
        <div class="grid two">${fileInput('banner', 'Event banner', settings.banner, 'removeBanner')}${fileInput('logo', 'Event logo', settings.logo, 'removeLogo')}</div>
        <p class="hint">Images can be PNG, JPEG or WebP, up to 1.5 MB each.</p>
      </section>
      <section class="panel stack" data-pane hidden><h2>Landing page</h2>
        ${input('heading', 'Page heading (defaults to event name)', settings.heading, { max: 140 })}
        ${area('introduction', 'Introduction (defaults to event description)', settings.introduction)}
        ${area('highlights', 'Highlights (one per line)', settings.highlights, false, 1000)}
        <div class="grid two">${input('color', 'Accent color', settings.color, { type: 'color' })}${select('font', 'Page font', fonts, settings.font)}</div>
        <h3>Page sections</h3><div id="sections-builder" class="stack" data-items="${esc(JSON.stringify(sections))}"></div>
        <div class="actions"><label>Section template<select id="section-template">${options(sectionTypes)}</select></label><button type="button" class="button secondary" data-add="sections">Add section</button></div>
      </section>
      <section class="panel stack" data-pane hidden><h2>Registration form</h2><p class="hint">Every registration includes a name and email for confirmations.</p>
        <div id="fields-builder" class="stack" data-items="${esc(JSON.stringify(fields.map(field => ({ ...field, options: field.options.join('\n') }))))}"></div>
        <div><button type="button" class="button secondary" data-add="fields">Add field</button></div>
      </section>
      <section class="panel stack" data-pane hidden><h2>Tickets and capacity</h2>
        ${input('limit', 'Event capacity', settings.limit, { type: 'number', needed: true, more: 'min="1" max="1000000"' })}
        <div class="grid two">${input('opens', 'Registration opens (optional)', settings.opens, { type: 'datetime-local' })}
        ${input('closes', 'Registration closes (defaults to event end)', settings.closes, { type: 'datetime-local' })}</div>
        <div id="tickets-builder" class="stack" data-items="${esc(JSON.stringify(tickets))}"></div>
        <div><button type="button" class="button secondary" data-add="tickets">Add ticket category</button></div>
      </section>
      <div class="editor-actions"><button type="button" class="button secondary" id="previous-step" hidden>Back</button><button type="button" class="button secondary" id="next-step">Continue</button>
      <button type="button" class="button secondary" id="preview-event">Preview</button><button class="button" type="submit">${event ? 'Save event' : 'Save draft'}</button></div>
    </form><dialog id="preview-dialog"><div class="dialog-header"><strong>Landing page preview</strong><form method="dialog"><button class="button secondary small">Close preview</button></form></div>
    <iframe title="Event landing page preview" sandbox></iframe></dialog>`;
}

function fieldControl(field, form) {
  const key = 'field-' + field.id;
  const submitted = form?.getAll(key) || [];
  const label = field.label + (field.required ? ' *' : '');
  if (field.type === 'textarea') return area(key, label, submitted[0], field.required);
  if (field.type === 'select') {
    return `<label>${esc(label)}<select name="${key}"${required(field.required)}><option value="">Choose an option</option>${options(field.options, submitted[0])}</select></label>`;
  }
  if (optionTypes.includes(field.type)) {
    return `<fieldset data-required-checks="${field.type === 'checkbox' && field.required}"><legend>${esc(label)}</legend>${field.options.map(option =>
      `<label class="check"><input type="${field.type}" name="${key}" value="${esc(option)}"${checked(submitted.includes(option))}${required(field.type === 'radio' && field.required)}>${esc(option)}</label>`).join('')}</fieldset>`;
  }
  const attributes = field.type === 'tel' ? 'pattern="\\+?[0-9][0-9 .\\(\\)\\-]{5,19}"' : field.type === 'number' ? 'step="any"' : '';
  return input(key, label, submitted[0], { type: field.type, needed: field.required, max: field.type === 'email' ? 254 : 3000, more: attributes });
}

export function landing(event, stock, csrf, { preview = false, blocked = '', error, form } = {}) {
  const settings = event.settings;
  const accent = settings.color;
  const rgb = accent.slice(1).match(/../g).map(part => parseInt(part, 16) / 255)
    .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  const luminance = rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722;
  const foreground = luminance > .179 ? '#000' : '#fff';
  const highlights = settings.highlights.split('\n').map(value => value.trim()).filter(Boolean);
  return `<article class="landing font-${settings.font.toLowerCase()}" style="--event-accent:${accent};--event-ink:${foreground}">
    ${preview ? '<p class="notice">Preview · Registration is disabled.</p>' : ''}
    <header class="event-hero">${photo(settings.banner, 'event-banner')}<div class="event-heading">
      ${photo(settings.logo, 'event-logo')}<p class="event-category">${esc(settings.category)} · ${esc(settings.mode)}</p>
      <h1>${esc(settings.heading || settings.name)}</h1><p class="lede">${esc(settings.introduction || settings.description)}</p>
      <div class="event-facts"><span>${formatDate.format(toInstant(settings.date + 'T' + settings.start))} · ${esc(settings.start)}–${esc(settings.end)} IST</span><span>${esc(settings.venue)}</span></div>
      ${!blocked && !preview ? '<a class="button accent" href="#registration">Reserve a seat</a>' : ''}
    </div></header>
    <div class="grid landing-grid"><div class="stack">
    ${highlights.length ? `<section class="panel"><h2>Highlights</h2><ul>${highlights.map(item => `<li>${esc(item)}</li>`).join('')}</ul></section>` : ''}
    ${settings.sections.map(section => `<section class="panel"><h2>${esc(section.title)}</h2>${photo(section.image, 'section-image')}<p class="multiline">${esc(section.body)}</p></section>`).join('')}
    <section class="panel"><h2>Organizer</h2><p><strong>${esc(settings.organizer)}</strong><br>${esc(settings.contact)}</p></section>
    </div><section class="panel stack registration" id="registration"><h2>Registration</h2>
    <p class="muted">${stock.remaining} ${plural(stock.remaining)} available · Free tickets</p>
    ${errorNotice(error)}${blocked ? `<p class="notice">${esc(blocked)}</p>` : ''}
    <form class="stack" action="/event/${esc(event.slug)}/register" method="post">${csrfInput(csrf)}
      <fieldset${blocked || preview ? ' disabled' : ''}><legend>Choose a ticket *</legend>
      ${stock.tickets.map(ticket => `<label class="check ticket"><input type="radio" name="ticket" value="${ticket.id}" required${checked(form?.get('ticket') === ticket.id)}${ticket.remaining ? '' : ' disabled'}><span><strong>${esc(ticket.name)}</strong><small>${ticket.remaining ? ticket.remaining + ' ' + plural(ticket.remaining) + ' left' : 'Sold out'}</small></span></label>`).join('')}</fieldset>
      <fieldset class="field-stack"${blocked || preview ? ' disabled' : ''}><legend>Participant details</legend>
      ${settings.fields.map(field => fieldControl(field, form)).join('')}</fieldset>
      <button class="button accent"${blocked || preview ? ' disabled' : ''}>Complete registration</button>
    </form></section></div></article>`;
}

export function confirmation(event, registration) {
  return `<section class="panel auth confirmation"><span class="success-mark" aria-hidden="true">✓</span><h1>Registration confirmed</h1>
  <p class="lede">You're registered for ${esc(event.settings.name)}.</p>
  <dl><dt>Registration ID</dt><dd><code>${esc(registration.id)}</code></dd><dt>Ticket</dt><dd>${esc(registration.ticket_name)}</dd></dl>
  <a class="button secondary" href="/event/${esc(event.slug)}">Back to event</a></section>`;
}

export function manage(event, stock, rows, filters, csrf) {
  const url = '/events/' + event.id;
  const action = (name, label, kind = 'secondary', message = '') => `<form action="${url}/${name}" method="post"${message ? ' data-confirm="' + esc(message) + '"' : ''}>${csrfInput(csrf)}<button class="button ${kind} small">${label}</button></form>`;
  const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
  return `<div class="page-head"><div><a class="back" href="/dashboard">← Dashboard</a><h1>${esc(event.settings.name)}</h1>
    <div class="actions">${badge(event.status, event.status)}${event.closed ? badge('Registration closed') : ''}</div></div>
    <div class="actions"><a class="button secondary" href="${url}/preview" target="_blank" rel="noopener">Preview</a><a class="button" href="${url}/edit">Edit event</a></div></div>
    <div class="grid two metrics"><div class="panel stat"><span>Total registrations</span><strong>${stock.total}</strong></div>
    <div class="panel stat"><span>Seats remaining</span><strong>${stock.remaining}</strong></div></div>
    <div class="grid dashboard-grid"><section class="panel"><h2>Ticket categories</h2>${stock.tickets.map(ticket =>
      `<div class="event-row"><strong>${esc(ticket.name)}</strong><span>${ticket.sold} registered · ${ticket.remaining} left</span></div>`).join('')}</section>
    <section class="panel"><h2>Publishing</h2>
    ${event.status === 'published' ? `<p><a href="/event/${esc(event.slug)}" target="_blank" rel="noopener">Open public event page ↗</a></p>
      <label>Public link<input data-copy-link value="/event/${esc(event.slug)}" readonly></label><button type="button" class="button secondary small copy" data-copy>Copy link</button>` : ''}
    <div class="actions space-top">
    ${event.status === 'published' ? action('unpublish', 'Unpublish') : action('publish', 'Publish event', '')}
    ${event.status === 'published' ? action(event.closed ? 'reopen' : 'close', event.closed ? 'Reopen registration' : 'Close registration') : ''}
    ${event.status !== 'cancelled' ? action('cancel', 'Cancel event', 'secondary', 'Cancel this event and take its public page offline?') : ''}
    ${action('delete', 'Delete event', 'danger', 'Permanently delete this event and its registrations?')}</div></section></div>
    <section class="panel participants"><div class="section-head"><h2>Participants</h2><a class="button secondary small" href="${url}/participants.csv?${esc(params)}">Export CSV</a></div>
    <form class="filters" action="${url}" method="get">
      ${input('q', 'Search name, email or phone', filters.q, { type: 'search', max: 150 })}
      <label>Ticket category<select name="ticket"><option value="">All categories</option>${stock.tickets.map(ticket =>
        `<option value="${ticket.id}"${filters.ticket === ticket.id ? ' selected' : ''}>${esc(ticket.name)}</option>`).join('')}</select></label>
      ${input('date', 'Registration date (IST)', filters.date, { type: 'date' })}
      <button class="button secondary small">Apply filters</button>${params.size ? `<a href="${url}">Clear</a>` : ''}</form>
    ${rows.length ? `<div class="table-wrap"><table><thead><tr><th>Participant</th><th>Ticket</th><th>Registered</th><th>Details</th></tr></thead><tbody>
    ${rows.map(row => `<tr><td><strong>${esc(row.name)}</strong><br><span class="muted">${esc(row.email)}</span></td>
    <td>${esc(row.ticket_name)}</td><td>${formatDate.format(new Date(row.created_at))}</td>
    <td><details><summary>View</summary><dl><dt>Registration ID</dt><dd>${esc(row.id)}</dd>
    ${JSON.parse(row.answers).map(answer => `<dt>${esc(answer.label)}</dt><dd class="multiline">${esc(Array.isArray(answer.value) ? answer.value.join(', ') : answer.value || '—')}</dd>`).join('')}</dl></details></td></tr>`).join('')}
    </tbody></table></div>` : '<p class="empty">No registrations match this view.</p>'}</section>`;
}

export { errorNotice, fieldTypes };
