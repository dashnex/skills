# Marketplace rules

Rules every marketplace module must follow beyond the Developer Style Guide, with how to check each one,
its severity and its fix. Cite them in findings as "§ Marketplace: <rule>". Read it for step 5 of a
review, or before submitting your own module.

## Contents

- [Scope of a review](#scope-of-a-review)
- [Namespace](#namespace)
- [minAppVersion](#minappversion)
- [Platform versions in peerDependencies](#platform-versions-in-peerdependencies)
- [Translations](#translations)
- [Platform libraries](#platform-libraries)
- [Events only collect data or announce what happened](#events-only-collect-data-or-announce-what-happened)
- [Widgets on members' dashboards](#widgets-on-members-dashboards)
- [Installer contact details](#installer-contact-details)
- [Rules covered in security.md](#rules-covered-in-securitymd)
- [Not findings](#not-findings)

Severity scale and the `Fix:` / `Consider:` wording: [report-format.md](report-format.md).

## Scope of a review

- **Only ask for what the developer controls.** The developer owns this package only — not `@dashnex/*`,
  the app, or other modules. Refactoring requests (deduplication, extracting shared code, moving logic
  between layers) stay inside this package. Never suggest moving code into `@dashnex/core` or any other
  package; code duplicated from or overlapping with another package is not a finding.
- **Read only.** Never install, import, require or run the module's code to review it.
- **Cloudflare D1 cannot rename tables.** No finding may ask for `ALTER TABLE … RENAME TO` or "rename the
  old table to `…_legacy`". For risky moves or drops, the fix is to leave the old table in place (copy
  what is needed, don't drop it).

## Namespace

Cite "§ Marketplace: namespace". Every **admin page** and every **API route** the module registers lives
under its namespace, so two developers can't ship the same page or endpoint:

- admin pages: `/admin/<namespace>/<page>`
- API routes: `/api/<namespace>/<…>`
- `<namespace>` = the package scope without `@` (`@acme/crm` → `/admin/acme/…`, `/api/acme/…`); for
  `@dashnex/<address>` it is the address. It must match the scope **exactly**.

**Check:** page registrations (`src/pages/index.tsx` or `dist/pages/index.js`, `client` entry), menu
listeners and links/redirects to its own pages; API routes (`src/routes/`, `dist/routes/index.js`,
`server` entry), External API and webhook registrations; `.d.ts` declarations. List each path.

| Finding | Severity |
|---|---|
| No namespace (`/admin/<page>`, `/api/<thing>`) | **high** |
| A namespace that doesn't match the scope (`@genxpro/…` using `/admin/genx/…` or `/api/genx/…`) | **medium**, name the scope it must use |

**Fix:** move every page and route under `/admin/<scope>/…` and `/api/<scope>/…`. Note for authors:
`dashnex module init` rewrites the template to `/<address>/page` and `/api/<address>`, which is correct
only for `@dashnex/<address>`; a namespaced module must move them (e.g. `/admin/acme/crm`, `/api/acme/crm`).

Use the same prefix for the module's other public identifiers: its own event names, MCP tool names
(`<namespace>_<action>`), automation step `type`s (`<namespace>_<event_or_action>`), External API paths
and roles (`<namespace>:read`, `<namespace>:write`) — see [integrations.md](integrations.md).

## minAppVersion

Cite "§ Marketplace: minAppVersion". `package.json` declares `dashnex.minAppVersion` as a valid semver
string: `"dashnex": { "minAppVersion": "1.1.0" }`.

| Finding | Severity |
|---|---|
| Missing, empty or not valid semver | **medium** |

`minAppVersion` gates only the app/template code. **Never** flag it as too low because of a platform
module feature — check the peer minimums instead (next rule).

## Platform versions in peerDependencies

Platform module versions come from `peerDependencies`, never `minAppVersion`. When a module is installed,
the installer checks its `peerDependencies` and offers to update the app's `@dashnex/*` modules that are
too old. So the peer minimums must cover every platform API the module uses, e.g.:

| Uses | Needs |
|---|---|
| `consumeRateLimit` and other abuse-protection helpers | `"@dashnex/core": ">=1.5.0"` |
| `waitUntil` / `context.waitUntil` | `"@dashnex/core": ">=1.11.0"` |
| `setOption(…, { serverOnly: true })` | `"@dashnex/system": ">=1.16.0"` |
| `contacts.optin_submitted`, `source` on `contacts.contact_created` | `"@dashnex/contacts": ">=1.9.0"` |
| `contacts.contact_delete_check`, `contacts.contact_merge_check`, `contacts.contact_merged`, `mode` on `contacts.contact_deleted`, `erasedLookup` | `"@dashnex/contacts": ">=1.11.0"` |
| `user` on `contacts.contact_deleted`, `ContactAccount` | `"@dashnex/contacts": ">=1.13.0"` |

A missing or too-low peer minimum is the finding (area `security`, dependencies item); rate it by what
happens on the oldest version the range allows ([report-format.md](report-format.md#severity)). Never
ask to raise `minAppVersion` for a platform module feature. **Fix:** raise the minimum in
`peerDependencies`. Modules the app may not have and whose code or types the module imports (`@dashnex/emails` for
Automations, `@dashnex/contacts`, `@dashnex/instrachat`, …) are optional peers. `@dashnex/api` and
`@dashnex/mcp` need no peer: their types come from `@dashnex/types` (`peerDependenciesMeta: { "<pkg>": { "optional": true } }`).
Version table and details: [publishing.md](../../dashnex-module/references/publishing.md#peerdependencies-vs-minappversion).

## Translations

Cite "§ Marketplace: translations". Find the locale catalogs (`src/locales/<locale>.json` or
`dist/locales/<locale>.js`, and the `locales` map in **both** the client and server entries). English is
the source of truth; every other language falls back to it. How catalogs work:
[localization.md](../../dashnex/references/localization.md).

| Finding | Severity |
|---|---|
| No English catalog (no `en`, or UI text only in another language) | **low**, `Consider:` add `en` with every UI string, registered in both entries |
| English only | **low**, `Consider:` (never an issue) offer translations into the app's default languages `es`, `es-419` and `pt`, one catalog per language mirroring `en`'s keys (missing keys fall back to English), registered in both entries |
| Ships some of `es`, `es-419`, `pt` | **low**, `Consider:` offer only the missing ones |
| Ships all of them | no finding |

Hard-coded, untranslated or raw-key text visible in the UI is a style finding (see
[style-checklist.md](style-checklist.md#ui-checks)).

## Platform libraries

Cite "§ Marketplace: platform libraries". Modules use what the platform already ships instead of bringing
their own. These are peers of `@dashnex/core` / `@dashnex/ui` / `@dashnex/system` and must be
`peerDependencies`, never `dependencies` or bundled into `dist/`:

| Need | Use | Not |
|---|---|---|
| UI framework | `react`, `react-dom` | Angular, Vue, Svelte, Preact, Solid, jQuery UI |
| Database | `drizzle-orm` | Prisma, Knex, Kysely, TypeORM, Sequelize, raw SQL builders |
| Validation | `zod` | Yup, Joi, Valibot, ajv, class-validator |
| Record IDs | `@paralleldrive/cuid2` | uuid / nanoid packages |
| i18n | `next-intl` (via `@dashnex/core`) | other i18n libraries |
| Rich text | `lexical` via `@dashnex/system` | other editors |
| UI kit | `@dashnex/ui` components (Radix/Base UI based), `lucide-react`, `react-hook-form` + `@hookform/resolvers`, `date-fns`, `sonner`, `react-day-picker`, `cmdk`, `vaul`, `framer-motion`, `clsx` / `tailwind-merge` / `class-variance-authority`, Tailwind | MUI, Ant, Chakra, Mantine, Bootstrap; other icon sets, form libs, date libs (moment, dayjs, luxon), toast libs |
| Phone numbers | `libphonenumber-js` | other phone parsing, hand-written phone regexes |
| Countries, states | `countries`, `countryStates`, `getStatesForCountry`, `hasStates` from `@dashnex/system/client` | own lists, other country packages |

**Check:** `dependencies` / `peerDependencies`, imports in source or `dist/`, and code that re-implements
one of these.

| Finding | Severity |
|---|---|
| A different UI framework or ORM; or a second copy of `react` / `react-dom` / `drizzle-orm` / `zod` in `dependencies` or bundled into `dist/` (breaks or conflicts with the app) | **high** |
| An alternative library, or own code duplicating one of the above (own country list, own phone parsing, another date/validation/UI lib) | **medium** |
| A platform library in `dependencies` instead of `peerDependencies`, not bundled | **low** |

**Fix:** name the platform replacement and move the package to `peerDependencies`.

## Events only collect data or announce what happened

Cite "§ Marketplace: events". A module may:

- (a) emit an event so other modules can **add to its data** — a `ctx` they fill in, like `core.request`
  or a `*.route_resolve` / `*_get` collector; or
- (b) emit an event **after something happened** in it, so others can react (`contacts.contact_created`,
  `inbox.message_received`).

Report as **medium** (`Fix:`):

- a listener that lets another module **command** this one (e.g. `blog_studio.newsletter_send` → this
  module sends a campaign; `x.do_something` → it writes, sends or charges);
- this module **emitting another module's event to make it act** or to get data back from it.

**Fix:** export a service from the server entry (`getX()` returning a typed object with the needed
methods, documented in the README) for other modules to import and call — with this package as an
optional peer of the caller — and remove the command listener. To get data from another module, import
that module's exported service instead of emitting its event. Listeners that only collect data or react
to "it happened" events are fine. Event system: [events.md](../../dashnex/references/events.md).

Before reporting a module that hooks another module's routes or reads its tables, check the events that
module emits and name the replacement ([security.md](security.md#3-ingress--incoming-surface)).

## Widgets on members' dashboards

- Placing the module's own widget on members' dashboards automatically (e.g. `POST /api/widgets`,
  `placeWidget`) is **allowed**.
- Once a member removes the widget it must **never come back**. If the module can place it again after a
  removal — e.g. its "already placed" flag lives only in the browser's `localStorage`, so another browser
  or cleared storage re-adds it — that is **medium**, `Fix:` remember the placement or removal
  server-side.

## Installer contact details

The developer already receives the installer's contact details from the platform when someone installs
the module (into the developer's Contacts, with the `dev.module_*` events). A module must not collect the
owner's name, email or website itself "to share with the developer" (consent checkbox, lead-capture
webhook). Report it as an egress finding ([security.md](security.md#2-egress--outgoing-requests)) and
`Fix:` remove the feature and any fields only it uses.

## Rules covered in security.md

These are marketplace rules too; their checks and severities live in [security.md](security.md):

| Rule | Section |
|---|---|
| Throttling on public entry points → medium | [Ingress](security.md#3-ingress--incoming-surface) |
| Slow work in listeners on public routes → `waitUntil` | [Ingress](security.md#3-ingress--incoming-surface) |
| Stored secrets must be encrypted (plaintext → high) | [Secrets](security.md#4-secrets-and-crypto) |
| No tracking of the installer or host | [Privacy and tracking](security.md#9-privacy-and-tracking) |

## Not findings

- `console.error` for errors without a `process.env.DEBUG` check — errors must always show. Only
  `console.log` / `info` / `debug` / `warn` need the check (Style Guide § Logging).
- Minified `dist/` or missing source maps — the developer's choice. Never ask for unminified code or
  source maps. Deliberate obfuscation (packed `eval`, string-array decoders, encoded payloads) is a
  security finding.
- Code duplicated from `@dashnex/*` or another module.
- Placing the module's own widget automatically (see above).
- Reading a visitor's IP for rate limiting or abuse protection, kept inside the app.
