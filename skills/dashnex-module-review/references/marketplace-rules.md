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
- [Package and page setup](#package-and-page-setup)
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
- API routes: `/api/<namespace>/<…>`, including feeds, embed scripts and images
- public and member pages: `/<namespace>/<…>`, or an address the app's admin can change in the module's
  settings ([pages.md](../../dashnex/references/pages.md#public-addresses-the-admin-can-change))
- `<namespace>` = the package scope without `@` (`@acme/crm` → `/admin/acme/…`, `/api/acme/…`); for
  `@dashnex/<address>` it is the address. It must match the scope **exactly**.

**Check:** page registrations (`src/pages/index.tsx` or `dist/pages/index.js`, `client` entry), menu
listeners and links/redirects to its own pages; API routes (`src/routes/`, `dist/routes/index.js`,
`server` entry), External API and webhook registrations; `.d.ts` declarations. List each path.

| Finding | Severity |
|---|---|
| No namespace (`/admin/<page>`, `/api/<thing>`) | **high** |
| A namespace that doesn't match the scope (`@genxpro/…` using `/admin/genx/…` or `/api/genx/…`) | **medium**, name the scope it must use |
| A public or member page at a fixed address outside the namespace (`/book`, `/pay`, `/hub`) | **medium**, `Fix:` make the address a setting the app's admin can change; don't ask to move it |
| The same page when the admin can already change its address | no finding |

**Fix:** move every admin page and API route under `/admin/<scope>/…` and `/api/<scope>/…`. Note for authors:
`dashnex module init` rewrites the template to `/<address>/page` and `/api/<address>`, which is correct
only for `@dashnex/<address>`; a namespaced module must move them (e.g. `/admin/acme/crm`, `/api/acme/crm`).

The module's other public identifiers start with the namespace too:

| Identifier | Name for `@acme/crm` |
|---|---|
| Own events | `acme_crm.deal_won` ([events.md](../../dashnex/references/events.md#emitting-your-own-events)) |
| Roles | `acme_crm:read`, `acme_crm:write` ([module-config.md](../../dashnex/references/module-config.md#dashnexjson)) |
| MCP tools, automation step `type`s | `acme_<action>`, `acme_<event_or_action>` ([integrations.md](integrations.md)) |
| External API paths | `/acme/…` |
| Tables and indexes | `acme_crm_deals` ([database.md](../../dashnex/references/database.md#how-the-database-is-shared)) |
| Bindings | `ACME_CRM_JOBS` ([module-config.md](../../dashnex/references/module-config.md#dashnexjson)) |

A table with a general name (`bookings`, `settings`) → **medium**: with `CREATE TABLE IF NOT EXISTS` two modules
silently share one table. For a released table the fix is a new table with the data copied, never a rename.
An event or role under another module's prefix (`contacts.…`, `core.…`) → **medium**. A name without the
namespace → **low**, `Consider:`. For names already released, never ask to rename: a renamed event, role or
tool breaks the modules, users and API keys that use it. `acme:read` (without the address) is not a finding.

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
| `consumeRateLimit` and other abuse-protection helpers | `"@dashnex/core": ">=1.6.0"`; `>=1.22.1` when the limit protects cost or security (before, a burst could exceed it) |
| `waitUntil` / `context.waitUntil` | `"@dashnex/core": ">=1.11.0"` |
| `core.route_resolve` | `"@dashnex/core": ">=1.12.0"` |
| `getTranslations` in routes, listeners, cron and queues | `"@dashnex/core": ">=1.15.0"` |
| `emit(…, { throwOnError: true })`, `EventListenerError` | `"@dashnex/core": ">=1.19.0"` |
| `./pages`, `ssr: true`, `core.page_resolve` | `"@dashnex/core": ">=1.20.0"`, `"@dashnex/system": ">=1.19.0"` |
| `lazyComponent`, `lazyListener` | `"@dashnex/core": ">=1.21.0"` |
| `formatDate`, `formatTime`, `formatDateTime` | `"@dashnex/core": ">=1.22.0"` |
| `setOption(…, { serverOnly: true })` | `"@dashnex/system": ">=1.16.0"` |
| `contacts.optin_submitted`, `source` on `contacts.contact_created` | `"@dashnex/contacts": ">=1.9.0"` |
| `contacts.contact_delete_check`, `contacts.contact_merge_check`, `contacts.contact_merged`, `mode` on `contacts.contact_deleted`, `erasedLookup` | `"@dashnex/contacts": ">=1.11.0"` |
| `user` on `contacts.contact_deleted`, `ContactAccount` | `"@dashnex/contacts": ">=1.13.0"` |

A missing or too-low peer minimum is the finding (area `security`, dependencies item); rate it by what
happens on the oldest version the range allows ([report-format.md](report-format.md#severity)). Never
ask to raise `minAppVersion` for a platform module feature. **Fix:** raise the minimum in
`peerDependencies`. Modules the app may not have and whose code or types the module imports (`@dashnex/emails` for
Automations, `@dashnex/contacts`, `@dashnex/instrachat`, …) are optional peers
(`peerDependenciesMeta: { "<pkg>": { "optional": true } }`). `@dashnex/api` and `@dashnex/mcp` need no peer:
their types come from `@dashnex/types`; only a module that imports `@dashnex/mcp` runtime exports lists it as an
optional one.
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
| `locales` registered in only one entry: server texts or the browser's language switch stay in English | **low** |
| An email or notice to someone else written in the language of the person who triggered it, instead of `resolveUserLocale()` | **low** |
| The module's own language switch calls `useSetLocale()` without saving the choice: a signed-in user's old language comes back | **low** |

Hard-coded, untranslated or raw-key text visible in the UI is a style finding (see
[style-checklist.md](style-checklist.md#ui-checks)).

## Platform libraries

Cite "§ Marketplace: platform libraries". Modules use what the platform already ships instead of bringing
their own. **Packages the app itself ships must be `peerDependencies`**, never `dependencies` or bundled into
`dist/`: `react`, `react-dom`, `vinext`, `drizzle-orm`, `zod`, `@paralleldrive/cuid2`, `lexical` and
`@lexical/*`, `next-intl`, `dompurify`. The libraries inside `@dashnex/ui` (`lucide-react`, `react-hook-form`,
`sonner`, `clsx`, …) are not shipped by the app: a module that imports one lists it in `dependencies`, and that
is not a finding. What to use for each need:

| Need | Use | Not |
|---|---|---|
| UI framework | `react`, `react-dom` | Angular, Vue, Svelte, Preact, Solid, jQuery UI |
| Database | `drizzle-orm` | Prisma, Knex, Kysely, TypeORM, Sequelize, raw SQL builders |
| Validation | `zod` | Yup, Joi, Valibot, ajv, class-validator |
| Record IDs | `@paralleldrive/cuid2` | uuid / nanoid packages |
| i18n | `next-intl` (via `@dashnex/core`) | other i18n libraries |
| Rich text | `lexical` via `@dashnex/system` | other editors |
| UI kit | `@dashnex/ui` components (Radix/Base UI based), `lucide-react`, `react-hook-form` + `@hookform/resolvers`, `date-fns`, `sonner`, `react-day-picker`, `cmdk`, `vaul`, `framer-motion`, `clsx` / `tailwind-merge` / `class-variance-authority`, Tailwind | MUI, Ant, Chakra, Mantine, Bootstrap; other icon sets, form libs, date libs (moment, dayjs, luxon), toast libs |
| Showing dates and times | `formatDate`, `formatTime`, `formatDateTime` from `@dashnex/core` ≥ 1.22.0 | `toLocale*String`, `Intl.DateTimeFormat`, other libraries |
| Sanitizing HTML | `dompurify` | other sanitizers |
| HTTP | `useAuth()`, `getGlobalAuthFetch()` | axios, SWR, React Query |
| Phone numbers | `libphonenumber-js` | other phone parsing, hand-written phone regexes |
| Countries, states | `countries`, `countryStates`, `getStatesForCountry`, `hasStates` from `@dashnex/system/client` | own lists, other country packages |

Author rules: [ui.md](../../dashnex/references/ui.md#libraries).

**Check:** `dependencies` / `peerDependencies`, imports in source or `dist/`, and code that re-implements
one of these.

| Finding | Severity |
|---|---|
| A different UI framework or ORM; or a second copy of `react` / `react-dom` / `drizzle-orm` / `zod` in `dependencies` or bundled into `dist/` (breaks or conflicts with the app) | **high** |
| An alternative library, or own code duplicating one of the above (own country list, own phone parsing, another date/validation/form lib), unless a row below says otherwise | **medium** |
| Not using `@dashnex/ui` components: hand-built buttons, dialogs, tables or inputs, another component library, icon set or toast lib | **low**, `Consider:` (never a requirement, even when bundled) use the `@dashnex/ui` component, named |
| A package the app ships in `dependencies` instead of `peerDependencies`, not bundled (except the four above) | **low** |
| Dates shown with `toLocale*String` or `Intl.DateTimeFormat`; axios, SWR or React Query for the app's own API | **low**, `Consider:` |
| Dates shown wrong: `useFormatter().dateTime` or `{when, date}` in a message (always UTC), or a date without a time formatted without `timeZone: 'UTC'` (a day early in America) ([localization.md](../../dashnex/references/localization.md#dates-and-time-zones)) | **medium** |
| `libphonenumber-js` or `date-fns` in `dependencies` or in `peerDependencies` | no finding until the app template ships them |

**Fix:** name the platform replacement; move a package the app ships to `peerDependencies`. Write **one** finding for
all `@dashnex/ui` gaps, not one per component. A visible problem caused by the module's own UI (unreadable
dark theme, broken mobile layout) is a separate style finding with its own severity.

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
to "it happened" events are fine. A module's own event emitted with `{ throwOnError: true }` so that others can
clean up before it removes a record is allowed too.

Also check, for each listener and each `emit` (rules: [events.md](../../dashnex/references/events.md)):

| Finding | Severity |
|---|---|
| A listener throws to deny access or stop an operation: the event bus only logs it and the operation goes on (except where the emitter passes `throwOnError`) | by effect; an access check that doesn't work is **high** |
| A listener changes the record whose event it handles, without a condition that ends the repetition | **high** |
| A listener on `core.*`, `core.request`, `core.params`, `core.route_resolve`, `core.page_resolve` or `system.before_page_load` queries the database or an outside service for paths the module doesn't own | **medium** |
| Pushes into the array of `core.menu_get` or `core.widgets_get`: the item is added again on every read | **medium**, `Fix:` use `system.menu_get` / `system.widgets_get` |
| Announces something before it is saved | **medium** |
| A released event renamed, or a payload field removed or renamed, in a minor or patch version | **medium** |
| Announces without `waitUntil`, or passes its own entity instead of a copy | **low** |
| Event missing from the README | README finding ([readme.md](../../dashnex-module/references/readme.md#how-review-checks-it)) |

Before reporting a module that hooks another module's routes or reads its tables, check the events that
module emits and name the replacement ([security.md](security.md#3-ingress--incoming-surface)).

## Package and page setup

Cite "§ Marketplace: module setup". Mistakes that break the app or the module's pages. Author rules:
[module-config.md](../../dashnex/references/module-config.md), [pages.md](../../dashnex/references/pages.md).

| Finding | Severity |
|---|---|
| No `./client` export, or a binding name another module can also use (`JOBS`, `QUEUE`): the app's build fails | **high** |
| `schedules`, queues or Durable Objects declared without a `./worker` entry that exports their handler | **high** |
| `[...rest]` anywhere but the end of a page path: every page after it stops matching | **high** |
| A page whose `layout` names a layout nobody registers: the page crashes | **high** |
| An app route, page or menu item that requires only a module role (`acme_crm:read`) while `dashnex.json` doesn't let `admin` inherit it: owners and admins get "Access denied" ([auth.md](../../dashnex/references/auth.md#module-roles)) | **high**, `Fix:` use `admin`, or add `"admin": ["acme_crm:write"]` |
| A public page without a public layout: visitors are sent to sign in, or get a 404 when the page is claimed in `core.page_resolve` | **medium** |
| Files directly in `public/` instead of a folder named after the module: they overwrite the app's files | **medium** |
| Browser code (pages, components, `client.ts`, client listeners) that imports a server entry such as `@dashnex/core` or `@dashnex/auth` (`import type` is fine): the whole server side is downloaded on every page | **medium**, `Fix:` import from `/client` |
| Menu items only in the `menu` field of the config: they are never shown | **medium**, `Fix:` a `system.menu_get` listener ([menu.md](../../dashnex/references/menu.md)) |
| A menu listener that waits for a request before adding its items (it delays the menus of all modules after it), or an `onClick` with a `path` that doesn't resolve to `true` (the click does nothing) | **medium** |
| Detail or edit pages that highlight *Home* because no sub-item covers their address ([menu.md](../../dashnex/references/menu.md#sub-items)) | **low** |
| A page with `roles` and a layout other than the default: signed-out visitors see "Access denied" instead of the sign-in page | **low** |
| `title: t('…')` instead of a getter: the title stays in the first language | **low** |
| `pages` without a `./pages` export | **medium** when a page uses `ssr: true`, else **low** |
| A plan limit (`variables`) checked only in the browser; a number variable whose pattern isn't exactly `^[1-9][0-9]*$` | **medium** |
| Pages or listeners for a single screen not loaded on demand | **low**, `Consider:` `lazyComponent` / `lazyListener` ([lazy-modules.md](../../dashnex/references/lazy-modules.md)) |

## Widgets on members' dashboards

Author rule: [ui.md](../../dashnex/references/ui.md#platform-ui-building-blocks).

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
