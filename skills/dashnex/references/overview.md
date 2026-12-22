# DashNex Overview

What DashNex apps and modules are, how a request flows through them, where files live, which platform modules exist and how to import them. Read first when you are new to a DashNex project, then open the reference for your task ([Where code goes](#where-code-goes)).

## Contents

- [Glossary](#glossary)
- [Architecture](#architecture)
- [Generated files (src/dashnex/)](#generated-files-srcdashnex)
- [App project structure](#app-project-structure)
- [Module project structure](#module-project-structure)
- [Platform modules](#platform-modules)
- [Import patterns](#import-patterns)
- [Tech stack](#tech-stack)
- [Coding conventions](#coding-conventions)
- [Everyday commands](#everyday-commands)
- [Where code goes](#where-code-goes)

## Glossary

| Term | Meaning |
|---|---|
| **Web application (app)** | A business's own vinext (Vite + React Server Components) application, created from the DashNex app template and deployed by DashNex as a serverless worker. It contains little code of its own: `@dashnex/core` discovers the installed modules and assembles pages, API routes, menus, widgets and listeners from them. |
| **Module** | An npm package with a `dashnex.json` file at its root. It contributes pages, API routes, menu items, widgets, event listeners, translations, database models and migrations, CLI commands, MCP tools, External API endpoints, schedules and queue handlers. Modules are isolated, upgradable and built by different teams without conflicts. |
| **Platform module** | A module published by DashNex under the `@dashnex` scope (see [Platform modules](#platform-modules)). |
| **Marketplace module** | A module built by a developer under their own namespace (`@acme/crm`), reviewed by DashNex and installed by businesses from the App Marketplace. Created with `dashnex module init`, submitted with `dashnex module submit`. |
| **Business** | The DashNex customer that owns an app. Its users sign in to the app with roles `owner`, `admin`, `user` (and anonymous `guest`); modules add their own roles, such as `contacts:read`. |
| **Registry** | Modules are published to the DashNex npm registry `https://npm.dashnex.com` and installed as regular dependencies. |
| **Module key** | The name a module is registered under in the app: `@dashnex/contacts` → `contacts`, any other scope → the full package name (`@acme/crm`), the app's own entries → `app`. It is also the translation namespace. |
| **ModuleConfig** | The default export of a module's `server.ts` and `client.ts` (type from `@dashnex/types`): `routes`, `listeners`, `locales`, `roles`, `env`, `bindings`, `schedules`, `sitemap` on the server; `pages`, `listeners`, `locales` on the client. |
| **Event / listener** | Modules talk through a shared event bus (`getEvents()`): an event carries a mutable context object, listeners registered in `ModuleConfig.listeners` read or change it, higher `priority` first. |
| **Binding** | A runtime resource a module declares in `dashnex.json` (`STORAGE`, `QUEUE`, `AI`, `RAG`, `BROWSER`, `AGENT`, `OBJECT`, …; full list in [bindings.md](bindings.md)) and reads with `getBinding(name)`. The shared database is `CORE_DB` (`getDatabase()`). |
| **minAppVersion** | `package.json` → `"dashnex": { "minAppVersion" }`: the oldest app template version the module works with. See [module-config.md](module-config.md). |

## Architecture

```
Browser ──► worker (src/dashnex/worker.ts, generated)
              │
              ├─ API route? (registered route, or claimed by a core.route_resolve listener)
              │     └─► @dashnex/core Router: core.request → core.route → core.params (auth: roles, guards)
              │            → handler(request, params, context) → core.error on throw → core.response (JSON)
              │
              └─ otherwise ─► vinext app router
                    src/app/[...path]/page.tsx → AuthPage (@dashnex/system) → module page for the path
                    src/app/api/[...path]/route.ts → handleRequest (@dashnex/core)

scheduled (cron) ─► the named export `scheduled(event, env, ctx)` of each module's `./worker` entry
queue batch      ─► `queue(batch, env, ctx)` on the default export of the owning module's `./worker` entry
```

- `@dashnex/core` holds the module registry (built at `dashnex build` time), the router for API routes and pages, the event bus, menu and widget aggregation, the mailer, database and binding access, i18n and realtime.
- A module's `package.json` `exports` are its entries:
  - `"."` → `dist/server.js`: routes, server listeners, and the services other modules import.
  - `"./client"` → `dist/client.js`: pages, client listeners, components. **Required even without UI**: the app imports it for every module, so a missing one breaks the build.
  - `"./pages"` → `dist/pages/index.js`: the same `pages` array the client entry uses, imported by the server so it can list paths and render `ssr: true` pages. The module template includes it.
  - `"./worker"` (only with schedules, queues, or `OBJECT` / `AGENT` bindings): `export async function scheduled(…)`, `export default { queue }`, and the Durable Object classes.
- Modules depend on each other through imports of exported services (`import { getContacts } from '@dashnex/contacts'`) and through events. They share one database; every module owns its own tables.
- Any package with a `dashnex.json` at its root is discovered as a module (since `@dashnex/core` 1.7.0); modules outside `@dashnex` are keyed by their full package name (since 1.8.5).
- Request lifecycle details: [best-practices.md](best-practices.md#request-lifecycle). Routes: [routes.md](routes.md). Pages: [pages.md](pages.md).

## Generated files (src/dashnex/)

`dashnex build` (also run by `postinstall`) writes these files. They are gitignored — never edit them; change the module or app config and rebuild.

| File | Purpose |
|---|---|
| `client.tsx` | Imports every module's `./client` entry, builds the client `ModuleRegistry`, instantiates `DashnexCore` |
| `server.ts` | Imports every module's server entry, builds the server `ModuleRegistry` (including `app`), registers the page manifest |
| `worker.ts` | Worker entry: routes requests to the DashNex router or vinext, dispatches `scheduled` (cron) and `queue` handlers to modules, re-exports Durable Object classes (suffixed `_<env>` outside live since core 1.13.1) |
| `pages.ts` | Page sources: each module's page paths plus its `./pages` entry. The server uses them to find the module that owns a path, render `ssr: true` pages, scope translations and answer 404 |
| `dashnex.css` | Tailwind `@source` directives for all modules + their CSS imports |

Run `dashnex build` again after installing, removing or linking a module, or after changing a module's `dashnex.json`.

## App project structure

```
my-app/
├── .dashnex/                 # CLI session + push/pull sync history for this app (gitignored; never delete)
├── .env                      # managed by DashNex — do not edit (gitignored)
├── .npmrc                    # registry + token, written by DashNex (deploy, then app pull) — never commit
├── .agents/skills/, .claude/skills/   # agent skills (this documentation)
├── AGENTS.md, CLAUDE.md      # app notes for agents
├── MIGRATE.md                # steps to move the app to a newer template version
├── dashnex.json              # app-level config (bindings, env, schedules); can be {}
├── package.json              # dependencies (@dashnex/* from npm.dashnex.com), postinstall runs dashnex build
├── next.config.mjs           # vinext config (re-exports @dashnex/system's)
├── vite.config.ts            # Vite config
├── wrangler.jsonc            # local runtime config written by `dashnex app pull` — do not edit; declare bindings in dashnex.json
├── tsconfig.json
├── postcss.config.mjs, tailwind.config.cjs   # Tailwind v4
├── prettier.config.mjs       # no semicolons, single quotes, 120 columns
├── migrations/               # the app's own migrations (.sql, or .ts with up/down)
├── public/                   # static assets; public/_headers caches /_next/static/* (hashed build files) for a year
├── packages/<address>/       # modules you develop, linked with "link:packages/<address>"
└── src/
    ├── app/
    │   ├── layout.tsx        # DashnexClient > DashnexIntlProvider > ThemeProvider > AuthProvider
    │   ├── page.tsx, [...path]/page.tsx   # AuthPage from @dashnex/system: resolves module pages
    │   ├── api/[...path]/route.ts         # handleRequest from @dashnex/core
    │   ├── uploads/[...path]/route.ts     # uploaded files
    │   └── icon.ts, apple-icon.ts, sitemap.ts, robots.ts, manifest.ts, error.tsx, not-found.tsx, …
    ├── client.ts             # the app's own client ModuleConfig (key "app")
    ├── server.ts             # the app's own server ModuleConfig (key "app")
    ├── locales/              # the app's translations; its `locales` keys are the app's languages
    ├── dashnex/              # GENERATED by dashnex build — do not edit
    └── styles/tailwind.css   # Tailwind entry: imports dashnex.css, sets the theme
```

- Put app-specific code in `src/server.ts` / `src/client.ts` (routes, pages, listeners) or, when it grows, in a module under `packages/`.
- Linked modules are served from their `src/` by `dashnex dev`; no `dist/` build is needed during development. See [development.md](development.md).

## Module project structure

`dashnex module init @<namespace>/<address>` (run in the app's root) creates `packages/<address>/` from the module template and adds `"@<namespace>/<address>": "link:packages/<address>"` to the app's `package.json`. Then run `dashnex install`. Folders marked `+` are not in the template; create them when you need them:

```
packages/<address>/
├── package.json        # name @<namespace>/<address>, "dashnex": { "minAppVersion" }, exports ".", "./client", "./pages"
├── dashnex.json        # bindings, env ({} if none)
├── AGENTS.md           # module docs for agents; keep CLAUDE.md identical to it
├── README.md           # what the module does — for businesses and developers
├── vite.config.ts, tsconfig.json, vitest.config.ts
├── migrations/         # + NNN_name.ts or .sql
├── public/             # static files, copied into the app
├── tests/
└── src/
    ├── server.ts, client.ts
    ├── routes/index.ts, pages/index.tsx, listeners/, models/
    ├── services/, schemas/, components/   # +
    ├── worker.ts       # + schedules, queue consumers, Durable Objects
    ├── commands/index.ts
    └── locales/en.json, es.json, es-419.json, pt.json
```

The template's sample paths (`/<address>/page`) are placeholders: move pages under `/admin/<namespace>/…` or `/<namespace>/…` and routes under `/api/<namespace>/…` ([pages.md](pages.md#paths-and-matching), [routes.md](routes.md#paths)).

Full layout and per-folder rules: [best-practices.md](best-practices.md#module-file-structure). Package fields: [module-config.md](module-config.md). Lifecycle from reservation to release: [../../dashnex-module/references/lifecycle.md](../../dashnex-module/references/lifecycle.md).

## Platform modules

Packages published under `@dashnex`. Each one's `README.md` (in `node_modules/@dashnex/<name>/`) documents its exported functions, components, events and API endpoints — read it before using a module.

**Framework packages**

| Package | Purpose |
|---|---|
| `@dashnex/core` | Module discovery and registry, API and page routing, event bus, menu and widget aggregation, database and bindings, mailer, i18n (pages and server code), realtime, rate limits and form tokens, `waitUntil` |
| `@dashnex/types` | TypeScript types for module interfaces (`ModuleConfig`, `AuthRoute`, `AuthPage`, `Guard`, `MigrationContext`, MCP and External API types) |
| `@dashnex/ui` | React component library (shadcn/ui v4, Radix UI, Tailwind v4) plus curated lucide icons; client entry only |
| `@dashnex/cli` | The `dashnex` command line: login, app create/pull/push/deploy, dev, build, db, module init/submit; loads modules' own commands |
| `@dashnex/system` | Options (key-value settings), file uploads, dashboard widgets, rich-text editor, auth pages and layouts, branding and metadata, sitemap, menus (`system.menu_get`) |
| `@dashnex/auth` | Sign-in and sign-up, JWT sessions, roles and `hasRole`, guards, OAuth sign-in, password reset, two-factor authentication, user management, people's saved language (`resolveUserLocale`) |

**Business modules**

| Package | Purpose |
|---|---|
| `@dashnex/contacts` | Contacts (leads and customers), tags, custom fields, opt-in forms, user profiles, import, contact language, erasing a person's data (right to be forgotten) |
| `@dashnex/emails` | Transactional templates, broadcast campaigns, suppression list, delivery tracking, email webhooks |
| `@dashnex/products` | Products and variants |
| `@dashnex/offers` | Offers and checkouts (one-time, subscription, usage-based, dynamic pricing set by another module), Stripe and DashNex Pay, purchases, subscriptions, invoices, coupons, entitlements |
| `@dashnex/portal` | Content pages (internal and public), navigation menus, media library, access by product or module |
| `@dashnex/inbox` | Shared team inbox: inboxes on email addresses, threads, labels, drafts, compose/reply/forward, spam handling |
| `@dashnex/affiliates` | Affiliate program |
| `@dashnex/tours` | Onboarding tours: guided step-by-step overlays |
| `@dashnex/video` | Video library and player |
| `@dashnex/instrachat` | AI chat agent with knowledge sources (RAG), conversations and escalation |
| `@dashnex/ultraxagent` | Ultra X Agent integration |

**Integration and platform services**

| Package | Purpose |
|---|---|
| `@dashnex/api` | External API: versioned `/api/v1` endpoints any module can publish, API keys with roles, generated OpenAPI docs |
| `@dashnex/mcp` | MCP server over HTTP: tools, resources and prompts contributed by modules |
| `@dashnex/oauth2-server` | OAuth 2.0 authorization server: authorization-code flow with PKCE, refresh tokens, consent screen, client management |
| `@dashnex/analytics` | Send business and product events (charges, usage) to the DashNex Events API from server or browser |
| `@dashnex/tracking` | First-party traffic and conversion tracking, funnel report, server-side forwarding to GA4, Meta, TikTok, X |
| `@dashnex/twilio` | Twilio Verify settings and the SMS two-factor provider |
| `@dashnex/changelog` | Public changelog page: updates by topic, draft / approve / publish, MCP tools and External API |
| `@dashnex/sentry` | Sentry error tracking for client and worker |
| `@dashnex/dev` | For module developers: records marketplace installs, renewals, refunds and uninstalls of your modules in Contacts and emits `dev.*` events |
| `@dashnex/example` | Example module showing the module patterns |

Which modules an app has depends on what the business installed: check the app's `package.json` or run `dashnex router` / `dashnex bindings`.

## Import patterns

Server code imports the package root; browser code imports `/client`. Never import a server entry from client code (pages, components, client listeners): it pulls server code into the browser bundle. Many names exist in both entries (`getEvents`, `getTranslations`, `hasRole`, `HttpError`); pick the one for where the code runs. Imports with only types (`import type`) are safe from either.

```ts
// Server (routes, services, listeners, models)
import { getDatabase, getBinding, getEvents, getMailer, HttpError, waitUntil, getTranslations } from '@dashnex/core'
import { getAuth, getUser, getUsers, hasRole, type User } from '@dashnex/auth'
import { getOption, setOption } from '@dashnex/system'
import { getContacts, type Contact } from '@dashnex/contacts'
import type { ModuleConfig, AuthRoute, AuthContext } from '@dashnex/types'

// Client (pages, components, client listeners)
import { getEvents, getTranslations, lazyComponent, lazyListener, useTranslations } from '@dashnex/core/client'
import { useAuth, hasRole, RoleGuard, getGlobalAuthFetch } from '@dashnex/auth/client'
import { ContainerLayout, FullWidthLayout, Upload, Editor } from '@dashnex/system/client'
import { Button, Input, Dialog, Table, HomeIcon, UserIcon } from '@dashnex/ui/client'
```

## Tech stack

| Layer | Technology |
|---|---|
| Framework | vinext (Vite + React Server Components, app router) — not Next.js |
| Runtime | Serverless worker on DashNex infrastructure (Cloudflare Workers runtime) |
| UI | React 19, `@dashnex/ui` (shadcn/ui v4, Radix UI, lucide icons), Tailwind CSS v4 |
| Database | Cloudflare D1 (SQLite) via Drizzle ORM; no transactions |
| Storage, queues, AI | Bindings declared in `dashnex.json` ([bindings.md](bindings.md)) |
| Validation | Zod 4 |
| IDs | `@paralleldrive/cuid2` |
| i18n | next-intl, wrapped by `@dashnex/core` |
| Rich text | Lexical (via `@dashnex/system` `Editor`) |
| Build | vinext (app); Vite library build with `preserveModules` (modules) |
| Package manager | pnpm |
| Registry | `https://npm.dashnex.com` |
| Language | TypeScript, strict |

## Coding conventions

- Follow the [Style Guide](style-guide.md) and [Best Practices](best-practices.md).
- Style with Tailwind classes and prefer `@dashnex/ui/client` components; avoid custom CSS files and match the structure of existing pages ([ui.md](ui.md)).
- App code: no semicolons, single quotes, 120-column lines (`prettier.config.mjs`).
- Validate input with Zod in services, not in route handlers; generate IDs with cuid2; define tables with Drizzle.
- Pass entity objects to functions, not IDs (`broadcast`, not `broadcastId`).
- Return a plain object from a handler; the framework sends `{ success, data?, error? }`. Throw `HttpError` for expected errors.
- Role hierarchy: `owner` > `admin` > `user` > `guest`; a higher role passes checks for the lower ones.
- Add `'use client'` to page components and other client components.
- Name event handlers with the `on` prefix (`onMenuGet`).
- User-facing text goes through translations, on the server too: API errors, emails and notices from routes, listeners, cron and queues use `getTranslations` from `@dashnex/core` ([localization.md](localization.md)).

## Everyday commands

```bash
dashnex app pull          # get an existing app (or: dashnex app create)
dashnex install           # install dependencies from npm.dashnex.com, then dashnex build
dashnex db migrate        # apply all modules' and the app's migrations locally
dashnex dev               # local dev server
dashnex build             # rebuild src/dashnex/ after changing modules or dashnex.json
dashnex i18n check        # find missing translations in the app
dashnex router            # list registered routes
dashnex app push --deploy # push and deploy (or: dashnex app push, dashnex app deploy)
dashnex module init @<namespace>/<address>   # start a marketplace module in packages/
```

All commands and flags: [cli.md](cli.md).

## Where code goes

Paths are inside a module (`packages/<address>/`). In the app itself use `src/server.ts` and `src/client.ts` the same way. Nothing is found by file name alone except `dashnex.json`, `migrations/`, `public/` and the entry files: register everything else as shown.

| To add | Write it in | Register it in | Read |
|---|---|---|---|
| API route | `src/routes/<entity>.ts` (handler), `src/routes/index.ts` (path, method, roles) | `server.ts` → `routes` | [routes.md](routes.md) |
| Business logic, database access, input validation | `src/services/<entity>.service.ts`, `src/schemas/<entity>.schema.ts` | re-export from `server.ts` what other modules may call | [best-practices.md](best-practices.md) |
| Table | `src/models/<entity>.model.ts` and a migration in `migrations/` | nothing; run `dashnex db migrate` | [database.md](database.md) |
| Page | `src/pages/<Page>.tsx`, `src/pages/index.tsx` (path, title, layout, roles) | `client.ts` → `pages`; `package.json` → `exports["./pages"]` | [pages.md](pages.md) |
| Menu item | `src/listeners/system.menu-get.tsx` | `client.ts` → `listeners`, event `system.menu_get` | [menu.md](menu.md) |
| Settings tab | `src/listeners/system.admin-settings-get.tsx` | `client.ts` → `listeners`, event `system.admin_settings_get` | [pages.md](pages.md#admin-settings-and-account-tabs) |
| Translations | `src/locales/<locale>.json` | `locales` in **both** `server.ts` and `client.ts` | [localization.md](localization.md) |
| Reaction to something in another module | `src/listeners/<module>.<event>.ts` | `server.ts` → `listeners` | [events.md](events.md) |
| MCP tool | `src/mcp-tools/<tool>.ts` | `server.ts` → `listeners`, event `mcp.tools_get` | [mcp.md](mcp.md) |
| External API endpoint | a handler that calls the same service | `server.ts` → `listeners`, event `api.routes_get` | [external-api.md](external-api.md) |
| Scheduled job, queue consumer | `src/worker.ts` | `dashnex.json` → `schedules` / `bindings`; `exports["./worker"]`; Vite `lib.entry` | [schedules.md](schedules.md), [queues.md](queues.md) |

Other topics (UI, auth, security, rate limits, Automations, AI, realtime, CLI): the task table in the skill's `SKILL.md`.
