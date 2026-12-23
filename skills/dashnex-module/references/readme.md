# Module README requirements

What a marketplace module's `README.md` must contain, how review checks it, and a skeleton to start
from. Read it before writing or updating a module README and before every `dashnex module submit`.

## Contents

- [Why the README matters](#why-the-readme-matters)
- [Required parts](#required-parts)
- [Rules for every part](#rules-for-every-part)
- [How review checks it](#how-review-checks-it)
- [Skeleton](#skeleton)
- [Example entries](#example-entries)

## Why the README matters

- A **business owner** reads it to decide whether to install the module and what they get.
- A **developer** reads it to build on the module: which events to listen to, which endpoints, MCP tools
  and exports to use.
- A **reviewer** compares it with the code. The code is the truth; the README must describe what the
  code really does.

`README.md` is always included in the published package (npm adds it even when `files` does not list
it), so the README in the submitted version is the one that is reviewed.

## Required parts

A part is required only when the module has the thing it describes. Write in plain words.

| # | Part | Required when | Content |
|---|---|---|---|
| 1 | **What it is** | always | Who it is for, the problem it solves, what an owner gets after installing. Business language, no build steps. |
| 2 | **Features** | always | Each page, widget and main action, and what the owner, a member or a visitor can do there. |
| 3 | **Setup** | it has settings, secrets, roles or outside accounts | What to fill in after installing; which outside account or API key is needed and where to get it; which roles the module adds (`dashnex.json` `roles`) and what they are for (usually External API keys). |
| 4 | **Data and outside services** | it stores records or calls outside services | What it stores, in plain words; **every** outside service it sends data to and what data goes there; what it does not touch. |
| 5 | **Events it emits** | it emits its own events | For each event: exact name, when it fires (before or after the response), payload fields, the exported TypeScript type, the module version that added it. |
| 6 | **Integrations** | it has any | External API endpoints and their roles; MCP tools; Automations triggers, conditions and actions; schedules (what runs and how often); queues; server/client exports meant for other modules. |
| 7 | **Limits** | the code has them | What it does not do; rate limits; plan or quota limits. |

Optional, never required by review:

- **Events it listens to** — other modules' events by exact name (e.g. `contacts.optin_submitted`) and
  what your module does on each. Useful for owners debugging behaviour; review does not ask for it.
- **Development / build steps** from the module template. They may stay, but they do not count toward
  any part above.

Do **not** add a requirements or dependencies section: the platform module versions are already in
`peerDependencies` in `package.json` (see [publishing.md](publishing.md)).

## Rules for every part

- **Exact identifiers.** Event names, endpoint paths, MCP tool names, automation step `type`s and
  TypeScript type names are copied from the code. A plain-language description without the identifier
  counts as missing.
- **Match the code.** A wrong event name or payload, a removed feature, a different outside service, or
  a feature the code doesn't have is a defect, not a style issue.
- **Part 4 must match what the module actually sends.** Reviewers build a table of every outgoing
  request (host, trigger, data sent) from the code; each host there must be in the README with the data
  it receives. A visitor's IP sent to an outside service must be stated here.
- **Events are the integration contract.** Other modules are told to listen to your events instead of
  hooking your routes or reading your tables ([events.md](../../dashnex/references/events.md)). An
  event missing from the README cannot be used.
- **Exports for other modules** (a `getX()` service from your server entry): name, methods, what they
  return, and that callers should list your package as an optional peer.
- **Settings:** for each, where the owner finds the value (e.g. "API key: Acme dashboard → Settings → API").
- **Keep it current.** Update the README in the same version that changes a feature, event, endpoint
  or outside service.

## How review checks it

Review lists from the code what the module offers — pages and widgets (admin, member, public),
settings and secrets, roles in `dashnex.json`, events it emits (its own `emit('<name>', …)` calls with
payload and exported `*Context` type), External API endpoints, MCP tools, Automations steps, schedules,
queues, exports, and outside services — and compares that list with the README.

The result is **one** finding, area `docs`, covering every gap. Its severity is the highest of its gaps,
and its title names the most serious gap first:

| Severity | Prefix | When |
|---|---|---|
| **medium** | `Fix:` (requirement) | No `README.md`; or it doesn't say what the module does for a business (only template text or developer steps); or a required part is missing for something the module has; or it describes something the code doesn't do or does differently (wrong event name or payload, removed feature, an outside service that isn't the one called). |
| **low** | `Consider:` (suggestion) | Every required part is there, but the business part is full of jargon, or a part is too thin to act on (an event without its payload, a setting without where to find the value). |

The Fix lists each missing or wrong item **with the content taken from the code**, ready to paste, e.g.
"Add an Events section: `acme.booking_created` — fires after a booking is saved, after the response;
payload `{ booking, contact }`; type `BookingCreatedContext`; since 1.4.0."

When the README covers everything, the report says "Complete" and there is no finding. Severity scale
and report layout: [report-format.md](../../dashnex-module-review/references/report-format.md).

## Skeleton

Copy, delete the parts your module doesn't need, and fill the rest from the code.

```markdown
# Acme Bookings

Online booking for service businesses. Visitors pick a service and a free time slot on your site;
you see and manage every booking in Admin → Bookings and the customer gets an email confirmation.

## Features

- **Booking page** (`/acme/book`, public): visitors choose a service, date and time, and enter name and email.
- **Admin → Bookings** (admins): list, filter, confirm or cancel bookings; export to CSV.
- **Dashboard widget** (admins): today's bookings.

## Setup

1. Admin → Bookings → Settings: add your services and working hours.
2. Optional: Google Calendar sync — paste an API key from Google Cloud Console → APIs & Services → Credentials.
3. External API: create a key in Settings → API with the role `acme_bookings:read` (or `acme_bookings:write` to change bookings).

## Data and outside services

- Stores services, working hours and bookings (name, email, phone, time, status) in its own tables.
- Creates or updates the visitor as a contact in Contacts and adds the tag `booking`.
- Google Calendar (`www.googleapis.com`): when a booking is confirmed — service name, time, customer name.
- Does not read or change other modules' data.

## Events

- `acme.booking_created` — after a booking is saved, after the response.
  Payload: `{ booking, contact }`. Type: `BookingCreatedContext`. Since 1.4.0.
- `acme.booking_cancelled` — after a booking is cancelled by the admin or the visitor, after the response.
  Payload: `{ booking, reason }`. Type: `BookingCancelledContext`. Since 1.5.0.

## Integrations

- External API (`/api/v1/acme/...`, role `acme_bookings:read` / `acme_bookings:write`):
  `GET /acme/bookings`, `GET /acme/bookings/:id`, `POST /acme/bookings/:id/cancel`.
- MCP tools (admins): `acme_bookings_list` (permission `acme_bookings:read`), `acme_bookings_cancel` (`acme_bookings:write`).
- Automations: trigger `acme_booking_created` (config: service); condition `acme_has_upcoming_booking`;
  action `acme_cancel_booking`.
- Schedule: every hour, sends reminders for bookings starting in the next 24 hours.
- Export (server): `getBookings()` → `{ listForContact(contact), cancel(booking, reason) }`.

## Limits

- One booking per time slot; no group bookings.
- Booking form: 5 submissions per visitor per 10 minutes.
```

## Example entries

Event:

```markdown
- `acme.booking_created` — fires after a booking is saved, after the response.
  Payload: `{ booking, contact }`. Type: `BookingCreatedContext`. Since 1.4.0.
```

Outside service:

```markdown
- Slack (`hooks.slack.com`, the webhook URL you paste in Settings): on every new booking —
  service, time, customer name. No email or phone is sent.
```

Setting:

```markdown
- **Stripe secret key** — Stripe Dashboard → Developers → API keys. Stored encrypted on the server;
  never shown again after saving.
```
