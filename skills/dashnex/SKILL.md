---
name: dashnex
description: DashNex framework reference for building DashNex web apps and modules — routes, pages, menu, UI, i18n, Drizzle/D1 database and migrations, events, auth and roles, rate limits, MCP tools, External API, Automations, bindings (KV, storage, AI, RAG, browser, queues, schedules, realtime), the dashnex CLI, and the Developer Style Guide. Use whenever you write, change, debug or explain code in a DashNex app or module (a project with dashnex.json, @dashnex/* packages or src/dashnex/), even if the user does not say "DashNex".
metadata:
  author: dashnex
---

# DashNex

DashNex apps are React + TypeScript web apps on Cloudflare Workers, assembled from **modules** (npm
packages such as `@dashnex/core`, `@dashnex/contacts` or a marketplace module `@acme/crm`). A module
contributes routes, pages, menu items, migrations, event listeners, MCP tools and more through its
`server` and `client` exports. Everything you need is in `references/` — read the file for your task
before writing code; don't guess framework APIs.

## Before you write code

1. Find where you are: an **app** has `dashnex.json` at its root and modules in `packages/<address>/`;
   a **module** has `package.json` with a `dashnex` field and `src/server.ts` / `src/client.ts`.
2. Read the reference(s) for the task (table below). For any new endpoint, service or migration also
   read [style-guide.md](references/style-guide.md) — reviewers check modules against it.
3. Look at how an existing first-party module in `node_modules/@dashnex/*` does the same thing.
4. Never edit generated files under `src/dashnex/` or anything in `node_modules/`.

## Task → reference

| Task | Read |
|---|---|
| Understand the architecture, glossary, project layout, which platform modules exist | [overview.md](references/overview.md) |
| `package.json` `dashnex` field, `dashnex.json`, server/client exports, module file layout | [module-config.md](references/module-config.md) |
| Add or change an API route, guard, handler | [routes.md](references/routes.md) |
| Add a page (admin, member, public) | [pages.md](references/pages.md) |
| Add a menu item | [menu.md](references/menu.md) |
| Build UI: components, forms, toasts, data fetching | [ui.md](references/ui.md) |
| Make a module's browser code load on demand (lazy pages, listeners, components); slow apps | [lazy-modules.md](references/lazy-modules.md) |
| Translate UI text, locale catalogs | [localization.md](references/localization.md) |
| Tables, models, migrations | [database.md](references/database.md) |
| Emit or listen to events; react to contacts, inbox, chat events | [events.md](references/events.md) |
| Current user, roles, access checks | [auth.md](references/auth.md) |
| Rate limits, form tokens, Turnstile on public entry points | [abuse-protection.md](references/abuse-protection.md) |
| Store secrets, call outside services, accept URLs or webhooks, render HTML, keep personal data | [security.md](references/security.md) |
| Two-factor providers | [two-factor.md](references/two-factor.md) |
| Expose tools to AI agents (MCP) | [mcp.md](references/mcp.md) |
| Expose a public REST API with API keys | [external-api.md](references/external-api.md) |
| Add Automations triggers, conditions, actions | [automations.md](references/automations.md) |
| Connectors | [connectors.md](references/connectors.md) |
| AI models, agents, RAG | [ai.md](references/ai.md) |
| Headless browser | [browser.md](references/browser.md) |
| KV, storage, service bindings, settings/secrets storage | [bindings.md](references/bindings.md) |
| Background jobs | [queues.md](references/queues.md) |
| Scheduled jobs (module schedules, app cron) | [schedules.md](references/schedules.md) |
| Live updates to the browser | [realtime.md](references/realtime.md) |
| `dashnex` CLI commands; a module's own CLI commands | [cli.md](references/cli.md) |
| Local setup, linking modules, tests | [development.md](references/development.md) |
| Code rules: REST design, responses, errors, layers, naming, logging | [style-guide.md](references/style-guide.md) |
| Patterns: handlers, services, models, schemas, cross-module imports, `waitUntil` | [best-practices.md](references/best-practices.md) |

Building, publishing or reviewing a **marketplace module**? Also use the `dashnex-module` and
`dashnex-module-review` skills.

## Rules that apply everywhere

- **Load browser code on demand:** pages through `lazyComponent`, listeners of page-specific events
  through `lazyListener`, never a server entry in client code — see [lazy-modules.md](references/lazy-modules.md).
- **Layers:** route handlers read the input, call a service and return its value; validation (`zod`),
  business logic and database access live in services; MCP tools and External API handlers call the same services.
- **Validate every input with `zod`.** Use the platform's libraries — `react`, `drizzle-orm`, `zod`,
  `@dashnex/ui`, `next-intl`, `@paralleldrive/cuid2` — as `peerDependencies`, never a second copy.
- **Stay in your namespace:** a module's pages live under `/admin/<namespace>/…`, its API under
  `/api/<namespace>/…`, its event, MCP tool and automation names start with `<namespace>`.
- **Events** only collect data or announce what happened. To make another module do something, import
  the service it exports; never emit its events to command it.
- **Public entry points** (anonymous pages, forms, widgets, webhooks) that cost money or send messages
  need a rate limit; slow outside calls run after the response with `waitUntil`.
- **Secrets** (API keys, tokens) are never stored in plaintext, logged, or returned to the browser — see
  [security.md](references/security.md).
- **Migrations** only move forward: never rename tables or drop ones older code may still use (foreign
  keys are enforced on D1, so a drop cascades) — see [database.md](references/database.md).
- **Platform versions:** when you use an API added in a platform module version, raise that module's
  minimum in `peerDependencies`. `dashnex.minAppVersion` gates only the app template code.
- Every UI string goes through translations, with English as the source catalog.

## If something is missing or wrong

These references ship with the installed skill version (see `skill.json` next to this file). If the
code in `node_modules/@dashnex/*` disagrees with a reference, the code wins — tell the user, and suggest
`dashnex skills update` to get the latest docs.
