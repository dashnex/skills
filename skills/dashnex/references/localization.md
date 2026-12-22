# Localization

Read before you write any user-facing text, add a locale catalog, translate on the server (API errors,
emails, cron), format dates or numbers, or change which languages an app offers.

## Contents

- [Model](#model)
- [Shipping translations in a module](#shipping-translations-in-a-module)
- [Key conventions](#key-conventions)
- [Using translations](#using-translations)
- [Menu labels and page titles](#menu-labels-and-page-titles)
- [Switching language](#switching-language)
- [Dates, numbers and currency](#dates-numbers-and-currency)
- [Dates and time zones](#dates-and-time-zones)
- [Server code outside a page](#server-code-outside-a-page)
- [Which language for texts with no visitor](#which-language-for-texts-with-no-visitor)
- [Fallback chain and regional variants](#fallback-chain-and-regional-variants)
- [Choosing the languages (application)](#choosing-the-languages-application)
- [Overriding module translations (application)](#overriding-module-translations-application)
- [CLI](#cli)
- [Checklist](#checklist)

## Model

DashNex wraps [next-intl](https://next-intl.dev) in `@dashnex/core`. Import every translation API from `@dashnex/core` (server) or `@dashnex/core/client` (browser) — **never from `next-intl`**.

- **English is the source and the fallback.** A missing translation falls back to English, then to the key path (`<namespace>.<key>`), so text is never blank.
- **Messages are namespaced per module.** The namespace is the module key: `@dashnex/contacts` → `contacts`; any other scope keeps the full package name (`@acme/crm` → `'@acme/crm'`); unscoped packages keep their name; the app's own strings are `app`. The module template's `'template'` namespace is rewritten by `dashnex module init`; if you rename the package later, rename the namespace everywhere.
- **The application decides which languages users can pick.** Modules only ship catalogs; a module's `fr.json` never adds French to an app.

## Shipping translations in a module

One JSON catalog per locale in `src/locales/`. `en.json` is the source of truth with every key; other locales mirror it and may omit keys (they fall back). Ship at least the app defaults `en`, `es`, `es-419`, `pt`.

```jsonc
// src/locales/en.json
{
  "nav": { "deals": "Deals", "stages": "Stages" },
  "meta": { "deals": { "title": "Deals", "description": "Your sales pipeline" } },
  "deals": {
    "empty": "No deals yet",
    "count": "{count, plural, one {# deal} other {# deals}}",
    "greeting": "Hello {name}"
  },
  "errors": { "dealNotFound": "Deal not found" }
}
```

Register code-split loaders on the `ModuleConfig` in **both** `src/client.ts` and `src/server.ts` (the server builds the SSR catalog and server translators from its registry; the client uses its own for live switching):

```ts
locales: {
  en: () => import('./locales/en.json'),
  es: () => import('./locales/es.json'),
  'es-419': () => import('./locales/es-419.json'),
  pt: () => import('./locales/pt.json'),
},
```

Only the active locale's chunk (plus English) is loaded. A loader may return an **array** of imports, deep-merged in order (later wins) — to split a large catalog (since `@dashnex/core` 1.10.0):

```ts
de: () => [import('./locales/de.json'), import('./locales/de-admin.json')],
```

## Key conventions

A page receives the **full** catalogs of `system`, `auth`, `app` and the module that owns the page. Every other module contributes only three top-level subtrees, so the shell can show its labels on any page:

| Subtree | Use it for |
|---|---|
| `nav.*` | Sidebar labels |
| `menu.*` | Dropdown (user menu) labels |
| `meta.*` | Page titles and descriptions |

Put menu labels and page titles under these keys, or they render as key paths on other modules' pages. Everything else (page content, forms, dialogs, errors) can live under any key.

Components your module renders on **other** modules' pages through events (account blocks, settings tabs, widgets, editor plugins) get your catalog loaded automatically before the event's listeners run. A component another module imports directly loads your catalog only once its first text is missing, so key paths flash on screen. To avoid that, the page calls the function from `useEnsureNamespaces()` (`@dashnex/core/client`) with your namespace before showing it — say so in your README.

Messages use ICU MessageFormat: `{name}`, `{count, plural, one {# deal} other {# deals}}`, `{gender, select, …}`. Use `t.rich(key, { b: (chunks) => <b>{chunks}</b> })` for inline markup. Never build sentences by concatenating translated fragments. Keys can't contain a dot (`.` separates levels). Don't put dates in messages (`{when, date}`): they show in UTC. Pass text made with `formatDate` instead.

## Using translations

| Where | API | Example |
|---|---|---|
| Client component | `useTranslations` (`@dashnex/core/client`) | `const t = useTranslations('@acme/crm'); t('deals.greeting', { name })` |
| Client code outside React (menu listeners, page config, client services) | `getTranslations` (`@dashnex/core/client`) | `const t = await getTranslations('@acme/crm'); t('nav.deals')` |
| Server component, API route, server listener, `scheduled()`, queue handler | `getTranslations` (`@dashnex/core`) | `const t = await getTranslations('@acme/crm')` |
| Dates and times | `formatDate` / `formatTime` / `formatDateTime` (`@dashnex/core/client` or `@dashnex/core`, since 1.22.0) | `formatDate(deal.closedAt, locale, { dateStyle: 'long' })` |
| Numbers, currency, relative time | `useFormatter` (client) / `getFormatter` (server components) | `format.number(deal.amountCents / 100, { style: 'currency', currency: 'USD' })` |
| Current locale | `useLocale` (client) / `getLocale` (server components only) / `t.locale` (anywhere) | `const locale = useLocale()` |
| Default language | `getDefaultLocale()` (`@dashnex/core` or `/client`, since 1.16.0) | see below |

`getTranslations` has the same interface on server and client: `await getTranslations('ns')`, or `await getTranslations({ namespace: 'ns', locale })` for a given language. The translator supports `t(key, values)`, `t.rich`, `t.markup`, `t.raw`, `t.has` and `t.locale`. The client version can also be called without `await` in synchronous module-scope code (page config); its keys return the key path until the catalog has loaded, which is why labels are getters.

## Menu labels and page titles

Labels built outside React must re-resolve when the language changes: expose them as **getters**. In a listener, `await` the translator **inside** the handler: that loads the module's catalog before the labels show.

```tsx
// src/listeners/system.menu-get.tsx
import type { MenuGetContext } from '@dashnex/system/client'
import { getTranslations } from '@dashnex/core/client'
import { BriefcaseIcon } from '@dashnex/ui/client'

export async function onMenuGet(context: MenuGetContext) {
  const t = await getTranslations('@acme/crm')

  context.items.push({
    get name() { return t('nav.deals') },
    position: 'sidebar',
    path: '/admin/acme/crm/deals',
    icon: BriefcaseIcon,
  })
}
```

```tsx
// src/pages/index.tsx — client-only page config: a module-scope translator is fine
const t = getTranslations('@acme/crm')

export const pages: AuthPage[] = [
  {
    path: '/admin/acme/crm/deals',
    get title() { return t('meta.deals.title') },
    get description() { return t('meta.deals.description') },
    component: DealsPage,
  },
]
```

If `server.ts` also imports the page config, initialise the translator lazily inside the getter ([pages.md](pages.md#titles-and-translations)). Page components are `'use client'` and use `useTranslations`; don't export Next `metadata` from them.

## Switching language

The language picker in the user menu switches instantly, without a reload, and saves the choice to the user's account. `useSetLocale()` alone only sets this browser's cookie: for a signed-in user you must save the choice too, or their saved language comes back on the next page load. To switch from your own UI:

```tsx
// src/components/LanguageSelect.tsx
'use client'

import { useAuth } from '@dashnex/auth/client'
import { getAvailableLocales, useLocale, useSetLocale } from '@dashnex/core/client'

export function LanguageSelect() {
  const locale = useLocale()
  const setLocale = useSetLocale()
  const { user, patch } = useAuth()

  async function change(next: string) {
    await setLocale(next)
    if (user) await patch('/api/auth/user', { locale: next })
  }

  return (
    <select value={locale} onChange={(e) => void change(e.target.value)}>
      {getAvailableLocales().map((code) => <option key={code} value={code}>{code}</option>)}
    </select>
  )
}
```

Components using `useTranslations`/`useLocale` re-render automatically; the menu and account tabs rebuild themselves. Code that resolves strings outside React render and caches them must rebuild on the client event **`auth.locale_changed`** (context `{ locale }`) — register the listener in `client.ts`. Since `@dashnex/core` 1.17.0; before, the event was `core.locale_changed` (removed). Pair with `@dashnex/system` ≥ 1.18.2.

On the server, `@dashnex/auth` emits `auth.locale_changed` with `{ user, locale, previous }` when a user's choice is saved.

## Dates, numbers and currency

Never hardcode `'en-US'` or call `toLocaleString()` without a locale.

- Dates and times: `formatDate` / `formatTime` / `formatDateTime` with the active locale (see [Dates and time zones](#dates-and-time-zones)) — not `toLocale*String` or `Intl.DateTimeFormat`, and never `format.dateTime`, which shows UTC instead of the user's time.
- Numbers, currency, relative time in React: `useFormatter()` (`format.number`, `format.relativeTime(date, new Date())`; without the second argument it logs an error), or `const locale = useLocale()` passed to `Intl.NumberFormat` / `toLocaleString(locale, …)` on numbers.
- Shared helpers take a required `locale: string` parameter instead of defaulting to English.
- API routes, listeners, cron, queues: use `t.locale` from `getTranslations` (or `localeFromRequest(request)` from `@dashnex/core`) with `formatDate` / `formatDateTime` for dates and `Intl.NumberFormat` for numbers. Don't call `getLocale()` there — it only works while a server component renders.
- Store dates in UTC; format for display only.

## Dates and time zones

Since `@dashnex/core` 1.22.0 (declare `"@dashnex/core": "^1.22.0"` in `peerDependencies`). Show dates and times with `formatDate`, `formatTime` and `formatDateTime` from `@dashnex/core/client` (browser) or `@dashnex/core` (server) instead of `toLocaleDateString` / `toLocaleTimeString` / `toLocaleString`, `Intl.DateTimeFormat` or `useFormatter().dateTime`.

**Why:** native formatting takes the UTC offset from the browser's own copy of the IANA time zone rules. Browsers that update rarely (e.g. Samsung Internet) keep outdated rules for months, so after a rule change — Manitoba's permanent UTC−5 from November 2026, for example — they show times an hour off. These helpers take the offset from IANA rules bundled in core (tzdata 2026f, years 2015–2037) and let `Intl` only render the text, so every module shows the same, correct time.

```ts
import { formatDate, formatDateTime, formatTime } from '@dashnex/core/client'

// Same arguments and output as date.toLocaleDateString / toLocaleTimeString / toLocaleString
formatDate(date: DateInput, locale?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions): string
formatTime(date: DateInput, locale?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions): string
formatDateTime(date: DateInput, locale?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions): string
// DateInput = Date | number (timestamp) | string (ISO)

const locale = useLocale()
formatTime(message.receivedAt, locale, { hour: 'numeric', minute: '2-digit' }) // "9:59 PM"
formatDate(message.receivedAt, locale, { month: 'short', day: 'numeric' })   // "Dec 19"
formatDateTime(event.startsAt, locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Winnipeg' })
```

- The time zone is `options.timeZone`, else the user's (`getTimeZone()` — the browser's or runtime's IANA zone, `'UTC'` if unreadable). On the server that is the runtime's zone (usually UTC), so pass the recipient's `timeZone` explicitly in emails and notices.
- **A date without a time** (`'2026-12-22'`: a birthday, a due date) means midnight UTC, so people in America see the day before. Pass `{ timeZone: 'UTC' }` for such values.
- **On a page rendered on the server** (`ssr: true`) the first render uses the server's zone and the browser then disagrees. Pass a fixed `timeZone`, or show the date after mount.
- Legacy zone names (`Asia/Calcutta`, `US/Central`) and any letter case work.
- **Fallback:** for an unknown zone or a date outside 2015–2037 they format natively, exactly like `toLocale*String`.
- With `timeZoneName`, the localized zone name is kept when the browser's rules agree with the bundled ones; otherwise it shows the offset (`GMT-5`, or `GMT-05:00` for long styles).
- `getTimeZoneOffset(date, timeZone?)` returns the zone's UTC offset in minutes east of UTC (`-300` for UTC−5) from the bundled rules, or `undefined` for an unknown zone or a date outside the bundled years. Use it for offset arithmetic (start of the user's day, "today" buckets) instead of `date.getTimezoneOffset()`.
- `TZDATA_VERSION` is the bundled IANA release (e.g. `'2026f'`). New IANA rules reach users with a `@dashnex/core` release.

## Server code outside a page

`getTranslations` from `@dashnex/core` works in API routes, server listeners, `scheduled()` and queue handlers since `@dashnex/core` 1.15.0 (1.14.0 had `getServerTranslations`, now deprecated). Declare `"@dashnex/core": ">=1.15.0"`.

```ts
// During a request: the requester's language. In a scheduled job or queue handler: the app's default.
import { getTranslations, HttpError } from '@dashnex/core'

export async function dealNotFound(): Promise<HttpError> {
  const t = await getTranslations('@acme/crm')
  return new HttpError(t('errors.dealNotFound'), 404)      // throw await dealNotFound()
}
```

```ts
// Text for someone else: their language, never the requester's
import { formatDate, getTranslations } from '@dashnex/core'
import { resolveUserLocale } from '@dashnex/auth'

export async function dealWonText(email: string, title: string, closedAt: Date) {
  const locale = await resolveUserLocale({ email })
  const t = await getTranslations({ namespace: '@acme/crm', locale })
  return {
    subject: t('emails.dealWon.subject', { title }),
    body: t('emails.dealWon.body', { title, date: formatDate(closedAt, locale, { dateStyle: 'long', timeZone: 'UTC' }) }),
  }
}
```

| Where | Language used |
|---|---|
| `{ namespace, locale }` | that `locale`, if the app offers it; if it is empty or not offered, **the rows below apply** (an admin's language, in an admin's request) |
| API route, server listener | `NEXT_LOCALE` cookie → signed-in user's saved language → `Accept-Language` → default |
| Server component | the page's language |
| `scheduled()`, queue handler | `getDefaultLocale()` |

The server loads the module's full catalog with the app's `@module` overrides and the fallback chain, cached per language for the worker's lifetime. A missing key returns its path. Never keep `t` or a locale in a service field or module variable: the next request may be another person's.

Zod messages are server text too. Build the schema per request with a translator:

```ts
// src/schemas/deal.schema.ts
import type { Translator } from '@dashnex/core'
import { z } from 'zod'

export const dealSchema = (t: Translator) =>
  z.object({ title: z.string().trim().min(1, t('errors.titleRequired')) })

// in the service
const input = dealSchema(await getTranslations('@acme/crm')).parse(data)
```

## Which language for texts with no visitor

People can have a saved language: account holders on the account (`user.locale`, set at sign-up and from the user menu), contacts on the contact (`contact.locale`). Ask `@dashnex/auth`:

```ts
import { resolveUserLocale } from '@dashnex/auth'
import { getTranslations } from '@dashnex/core'

const locale = await resolveUserLocale({ email: contact.email })   // or { user }
const t = await getTranslations({ namespace: '@acme/crm', locale })
```

`resolveUserLocale({ user?, email?, request? })` (since `@dashnex/auth` 1.12.0) returns the saved language (account first, then other modules such as contacts via `auth.locale_resolve`), else — only if you pass `request`, i.e. the person is the one making it — their browser language, else `getDefaultLocale()`. Never pass the request of an admin whose action emails someone else. Its answer is always a language the app offers, so pass that to `getTranslations`, not a raw `contact.locale` or `user.locale`. With no `user` and no `email` it answers for whoever makes the current request, so check that the contact has an email first; in cron/queues it returns `getDefaultLocale()` (since 1.12.2).

| Recipient | Language |
|---|---|
| Visitor making the request | `getTranslations('ns')` |
| Anyone else with an account or contact (reminders, booking emails, newsletters) | `resolveUserLocale({ email })` / `resolveUserLocale({ user })` |
| Site owner notices | `resolveUserLocale({ user: owner })` |

- Saving someone's language (a record your module creates): `matchLocaleFromRequest(request)` from `@dashnex/core` (since 1.18.0) returns their cookie/browser language **only if the app offers it**, else `null` — store `null` rather than a fallback.
- Modules that store languages for people can answer `auth.locale_resolve` (`{ user?, email?, request?, locale? }`): set `context.locale` only if it is still empty.
- `getDefaultLocale()` is the app's default language: env `NEXT_PUBLIC_DEFAULT_LOCALE` if it names an offered language, else `en`. Use it, not `DEFAULT_LOCALE` (always `'en'`, the source language), for texts with no visitor. Say in your README which texts go out in the default language.

## Fallback chain and regional variants

Catalogs merge from least to most specific, rooted at English:

| Active locale | Merge order (last wins) |
|---|---|
| `en` | `en` |
| `es` | `en` → `es` |
| `es-419` | `en` → `es` → `es-419` |

A regional catalog only needs the strings that differ (`es-419.json` can be almost empty). Browser languages map automatically: `de-DE` → `de`, `pt-BR` → `pt`, Latin-American Spanish (`es-MX`, `es-AR`, …) → `es-419` when the app offers it.

## Choosing the languages (application)

The selectable languages are the keys of the **application's own** `locales` map (`src/client.ts` and `src/server.ts` of the app), with the default language first, then English. The picker, browser-language detection, saved preferences and `dashnex i18n check` follow this list.

| App `locales` | Selectable |
|---|---|
| not set or `{}` | `en`, `es`, `es-419`, `pt` |
| `{ en }` | English only |
| `{ en, es, de }` | `en`, `es`, `de` |
| `{ de }` | `en`, `de` (English can't be removed) |

- **Add a language:** create `src/locales/de.json` in the app and add `de: () => import('./locales/de.json')` to `locales` in both entries. Modules without German fall back to English until translated or overridden.
- **Remove a language:** delete its loader from both entries and the file. Saved preferences, cookies and browsers asking for it fall back.
- **Default language:** set `NEXT_PUBLIC_DEFAULT_LOCALE` (e.g. `de`) to a language in the list.

## Overriding module translations (application)

An app can rewrite any module's text, or translate a module into a language it doesn't ship, from its own catalogs. A top-level key starting with `@` names the module: the package name (`"@dashnex/system"`, `"@acme/crm"`), or `@` + the name of an unscoped package. All other top-level keys are the app's own strings (`app`).

```jsonc
// app src/locales/de.json
{
  "hello": "Hallo",
  "@dashnex/system": { "menu": { "home": "Startseite", "myAccount": "Mein Konto" } },
  "@acme/crm": { "nav": { "deals": "Geschäfte" } }
}
```

- Overrides merge over the module's catalog **at each fallback level**: an `en` override changes English only; the module's own Spanish still wins in Spanish.
- Use the module's key paths (its `src/locales/en.json`, or `dist/locales/en.js` of the installed package).
- Only the app can override; `@` keys in a module's catalog are just that module's strings. `@` keys for unknown modules are ignored (and reported by `dashnex i18n check`).
- Large overrides can live in their own files via the array loader form.

## CLI

Run these in an **application** that has the module installed or linked, not in the module's own folder.

```bash
dashnex i18n check                                   # missing translations in the app's catalogs, per selectable language
dashnex i18n check --all                             # also every installed module (app overrides count as translated)
dashnex i18n check --all --locale es-419 --show-fallback
dashnex i18n scan                                    # hardcoded UI text in the app (JSX text, placeholder/title/alt/aria-*)
dashnex i18n scan --module @acme/crm --max 50        # one module ('app' for the app); --all for every module
```

`check` exits 1 when translations are missing or a catalog file is not registered in both entries, so it can gate CI. `scan` exits 1 on any finding, skips modules installed without source, and is a guess: brand names and sample values are false alarms, and text in your own component props (`emptyText="…"`) isn't found. Both accept `--json`.

## Checklist

- [ ] All user-facing text uses `useTranslations` / `getTranslations` — `dashnex i18n scan --module <pkg>` lists only names and sample values
- [ ] Server code (routes, listeners, cron, queues, emails) uses `getTranslations` from `@dashnex/core`; nothing imports `next-intl`
- [ ] `en.json` holds every key; `es`, `es-419`, `pt` complete or intentionally falling back
- [ ] `locales` registered identically in `src/client.ts` and `src/server.ts`
- [ ] Menu labels under `nav.*`/`menu.*`, page titles under `meta.*`, exposed as getters
- [ ] Emails and notices use the recipient's language (`resolveUserLocale`), not the sender's
- [ ] A language switch of your own also saves the choice for signed-in users
- [ ] Dates, numbers and currency use the active or recipient locale; dates and times go through `formatDate` / `formatTime` / `formatDateTime` (`@dashnex/core` ≥ 1.22.0); dates without a time use `timeZone: 'UTC'`
- [ ] `peerDependencies` cover the i18n features used (`@dashnex/core` ≥ 1.15.0 for server `getTranslations`, ≥ 1.17.0 for `auth.locale_changed`; `@dashnex/auth` ≥ 1.12.0 for `resolveUserLocale`)
- [ ] `dashnex i18n check --all` passes
