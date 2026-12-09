# CampusFest

CampusFest lets organizations build and publish event pages, accept free registrations, and manage participants. The event editor leads organizers through event details, the landing page, the registration form and tickets.

## Run locally

Use Node.js 24 or later. The application has no npm dependencies.

```sh
cp .env.example .env
npm run seed
npm start
```

Open [localhost:3000](http://localhost:3000). Sign up to start from scratch or use the local account created by the seed script.

| Demo credential | Value |
| --- | --- |
| Email | `demo@campusfest.example` |
| Password | `CampusFest-demo-2026` |

The server creates the database and tables on first use. The seed command is optional, preserves existing accounts and is intended for local development. Run `npm test` for the integration test. It uses an in-memory database and a loopback server.

### Confirmation emails

By default the app captures each email in the SQLite `outbox` table. This mode works offline and lets reviewers inspect the subject, body, recipient and delivery status.

To send emails, add a Resend API key and a verified sender address in `.env` as `RESEND_API_KEY` and `MAIL_FROM`. The server attempts delivery after committing the registration and records `sent` or `failed`. Confirmation pages work independently of the mail provider. Failed mail stays in the outbox for inspection. Automatic retries are outside this implementation.

### Deployment

Run `npm start` on a Node host with a persistent volume for `DATABASE_PATH`. Set `HOST=0.0.0.0` if required by the host, use its assigned `PORT`, and set `SECURE_COOKIES=true` behind HTTPS. Keep SQLite on a local persistent filesystem and deploy a single Node instance. Store credentials as environment variables and omit the demo seed on a public deployment.

## Stack and design

- **Node.js and server-rendered HTML.** Organizers and visitors use ordinary web routes and forms. Browser JavaScript handles the event wizard, builder controls, preview and clipboard. The same server template renders previews and public pages.
- **SQLite.** A relational database provides foreign keys, indexes, durable storage and write transactions with minimal local setup. `BEGIN IMMEDIATE` serializes capacity checks and registration writes. The confirmation email record is saved in the same transaction.
- **Scrypt and cookie sessions.** Passwords use scrypt with random salts. Session tokens are random and stored as hashes. Every organizer event lookup uses the organization ID from the verified session. Mutations require a CSRF token.
- **Local image storage.** Images are size-checked and restricted to PNG, JPEG and WebP. Their data is stored in SQLite, so backing up the database preserves the event media.

## Database schema

```mermaid
erDiagram
    ORGANIZATIONS ||--o{ SESSIONS : owns
    ORGANIZATIONS ||--o{ EVENTS : owns
    EVENTS ||--o{ REGISTRATIONS : receives
    REGISTRATIONS ||--|| OUTBOX : creates
```

| Table | Important fields and constraints |
| --- | --- |
| `organizations` | Numeric ID, unique normalized email, name, phone, description, logo and password hash |
| `sessions` | Hashed session token, organization foreign key and expiration |
| `events` | Organization foreign key, unique readable slug, publication status, registration closure flag and JSON settings |
| `registrations` | UUID, event foreign key, stable ticket ID, ticket label at booking, searchable identity fields, answer snapshot and UTC timestamp |
| `outbox` | Registration foreign key as primary key, recipient, subject, message body and status |

The editor saves the event settings together. Sections are ordered in the settings document. Registration fields and ticket categories have stable IDs. Registrations retain the ticket name and each answer's label at booking time, so old responses remain readable after form edits. Removing a category with existing bookings or lowering capacity below bookings is rejected.

## Implemented

- Organization signup, login and logout, with organization-scoped event and participant access.
- Dashboard counts, upcoming and past events, and recent registrations.
- Event setup with image uploads, one responsive landing-page template, custom sections, reorder controls, colors, fonts and preview of unsaved edits.
- Registration form builder with required and optional short text, long text, email, phone, number, dropdown, radio, checkbox and date fields.
- Free ticket categories, ticket and event capacity, registration windows and remaining seats.
- Publishing, unpublishing, cancellation, manual closure and reopening, and deletion.
- Public registration with a confirmation page, a unique registration ID and a confirmation email through the configured provider.
- Participant details, search, ticket and date filters, and CSV export with answers from removed fields included.

## Assumptions and limits

- Event scheduling, registration windows and date filters use India Standard Time. Events start and end on the same calendar day. Registration opens immediately if no start is set and ends at the event's end time if no registration end is set.
- Name and email are required identity fields. Multiple reservations can share an email. The first answered phone field is stored separately for participant search.
- A published event uses its saved settings immediately. Cancelled events disappear from public access and can be republished. Republished cancellations remain closed until reopened. An event slug is assigned once on creation.
- Counted seats represent confirmed registrations. No temporary holds or participant-side cancellation flow are used.
- The dashboard and CSV export load the matching rows together. For larger events, add pagination and streamed exports. Add reverse-proxy rate controls before opening the deployment to unrestricted traffic.
- Platform admin, QR tickets, multiple layout templates, promotional video, drag-and-drop, registration charts and file upload fields are outside scope.

## Walkthrough

Create an organization, then create an event with a future date. Add a schedule and FAQ, change the accent color, add a required custom question and configure two ticket categories. Preview and save the draft. Publish it, open the public link in a separate browser session and register. Return to the dashboard, open the participant record, filter the list and export CSV.
