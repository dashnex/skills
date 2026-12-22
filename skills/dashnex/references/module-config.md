# Module Configuration

Read when you create or change a module's `package.json`, `dashnex.json`, `src/server.ts` / `src/client.ts`
default exports, or add an entry point (`./worker`, CLI commands, `public/` assets).

## Contents

- [How the app finds and loads a module](#how-the-app-finds-and-loads-a-module)
- [File structure](#file-structure)
- [package.json](#packagejson)
- [dashnex.json](#dashnexjson)
- [ModuleConfig](#moduleconfig)
- [src/server.ts](#srcserverts)
- [src/client.ts](#srcclientts)
- [Other entry points: worker, commands, public assets](#other-entry-points-worker-commands-public-assets)
- [The app's own config](#the-apps-own-config)
- [Checklist](#checklist)

## How the app finds and loads a module

`dashnex build` (runs on every install) scans `node_modules/*` and `node_modules/@scope/*`:

- **A package is a module if and only if it contains `dashnex.json`.** Any package name works (`@dashnex/x`, `@acme/crm`, `my-module`).
- It imports `<pkg>/client` for every module (required) and `<pkg>` (server entry) when `dist/server.js` exists (linked modules: `src/server.ts`, exactly that name, or `dist/server.js`), and builds two registries in the generated `src/dashnex/client.tsx` and `src/dashnex/server.ts`.
- Registry key = **module key**: `@dashnex/contacts` → `contacts`; any other scope keeps the full name (`@acme/crm`); unscoped stays as is; the app's own entries are `app`. The key is also the translation namespace and the migration-tracking key.
- A module counts as **linked** (served from `src/`) only when it is in the app's `dependencies` as `link:packages/<address>`; `dashnex module init` writes that.
- Modules are registered in alphabetical order, then `app`. On a duplicate route (same method + path) the later one silently wins — never reuse another module's paths.
- The server learns a module's pages from two places: the `./pages` entry (`exports["./pages"]`), and a regex for `path: '<literal>'` over `src/pages/index.ts(x)` (linked) or `dist/pages/index.js` (installed). Keep the page list in that file, export it as `pages`, and write paths as string literals. Don't put other `path: '/…'` literals in it: each one is taken for a page. A module that declares pages only inside `client.ts` still works (since `@dashnex/core` 1.21.1), but while it is installed the server sends unknown paths to the browser instead of answering 404.

## File structure

```
packages/<address>/
├── package.json         # name, exports, dashnex.minAppVersion, peerDependencies, files
├── dashnex.json         # module marker: roles, env, bindings, schedules, variables ({} if none)
├── AGENTS.md            # agent docs; keep CLAUDE.md identical to it
├── README.md
├── migrations/          # NNN_name.sql | NNN_name.ts
├── public/              # copied into the app's public/ on build
└── src/
    ├── server.ts        # default export: server ModuleConfig + re-exports for other modules
    ├── client.ts        # default export: client ModuleConfig + re-exported components/hooks
    ├── worker.ts        # optional: scheduled / queue handlers, Durable Object classes
    ├── routes/index.ts  # routes array (AuthRoute[])
    ├── services/ services/client/ models/ schemas/ guards/ listeners/ mcp-tools/
    ├── pages/index.tsx  # pages array (literal paths)
    ├── components/
    ├── commands/index.ts
    └── locales/en.json es.json es-419.json pt.json
```

Per-folder rules: [best-practices.md](best-practices.md#module-file-structure).

## package.json

```jsonc
{
  "name": "@acme/crm",                       // the reserved name; set by `dashnex module init`
  "version": "1.0.0",
  "description": "Deals pipeline for small teams",
  "type": "module",
  "dashnex": { "minAppVersion": "1.1.3" },
  "exports": {
    ".":        { "types": "./dist/server.d.ts", "default": "./dist/server.js" },
    "./client": { "types": "./dist/client.d.ts", "default": "./dist/client.js" },
    "./pages":  { "types": "./dist/pages/index.d.ts", "default": "./dist/pages/index.js" },
    "./worker": { "types": "./dist/worker.d.ts", "default": "./dist/worker.js" }   // only if you have src/worker.ts
  },
  "files": ["dist", "migrations", "public", "dashnex.json", "AGENTS.md", "CLAUDE.md"],
  "scripts": { "build": "vite build", "dev": "vite build --watch --mode development", "test": "vitest run" },
  "peerDependencies": {
    "@dashnex/auth": "^1.14.0",
    "@dashnex/core": "^1.21.0",
    "@dashnex/system": "^1.19.0",
    "@dashnex/ui": "^1.2.6",
    "@paralleldrive/cuid2": "^3.0.6",
    "drizzle-orm": "^0.45.1",
    "react": "^19.2.8",
    "react-dom": "^19.2.8",
    "vinext": "^1.0.0-beta.9",
    "zod": "^4.0.0"
  },
  "devDependencies": { "@dashnex/types": "^1.10.0" /* + the peers above, vite, vitest, typescript */ },
  "publishConfig": { "registry": "https://npm.dashnex.com/" }
}
```

| Field | Rule |
|---|---|
| `name` | The reserved package name. Don't rename after reserving: the module key and translation namespace derive from it. |
| `type` | `"module"` (ESM only). |
| `exports["."]` | Server entry (`dist/server.js`). Required if the module has routes, server listeners, models or services. |
| `exports["./client"]` | Client entry. **Always required** — the app imports `<pkg>/client` for every module. |
| `exports["./pages"]` | The page list for the server; required for `ssr: true` pages. The template has it, with a test that checks it. Remove it only if the module has no pages. See [pages.md](pages.md#server-rendered-pages). |
| `exports["./worker"]` | Required when `dashnex.json` declares `schedules`, `QUEUE`, `OBJECT` or `AGENT` bindings: the generated worker imports `<pkg>/worker`. See [schedules.md](schedules.md), [queues.md](queues.md), [bindings.md](bindings.md). |
| `dashnex.minAppVersion` | Inclusive floor for the **app template** version (the app's own `package.json` `dashnex.version`). An older app can't install or upgrade to this module version ("Requires app vX"). Required for marketplace review; valid semver. |
| `dashnex.maxAppVersion` | Optional, advisory ("last tested on"). Newer apps are not blocked; the business sees "may not work with app vX" next to the version. |
| `peerDependencies` | Every `@dashnex/*` module you import and every library the app already ships (`react`, `react-dom`, `zod`, `drizzle-orm`, `@paralleldrive/cuid2`, `lexical`, `next-intl`, `dompurify`, `vinext`; full list: [ui.md](ui.md#libraries)). Minimums must cover the newest platform API you use. Mirror them in `devDependencies` for local builds. |
| `peerDependenciesMeta` | Mark optional integrations (`@dashnex/mcp`, `@dashnex/api`, another developer's module) `{ "optional": true }` and import them dynamically in `try/catch`. |
| `dependencies` | Only third-party packages the app does not ship. Empty is normal. |
| `files` | What gets published. `dist`, `migrations`, `public`, `dashnex.json` and the agent docs. Never `src`, tests or `.env`. |
| `scripts` | No `preinstall` / `install` / `postinstall`. |

**peerDependencies vs minAppVersion.** Platform module features (e.g. `waitUntil` needs `"@dashnex/core": ">=1.11.0"`) are gated by `peerDependencies` — the installer offers to update too-old platform modules. `minAppVersion` gates only the app template code; never raise it to get a platform module feature. Details: [../../dashnex-module/references/publishing.md](../../dashnex-module/references/publishing.md).

Common "since" versions for the files in this group:

| You use | Minimum |
|---|---|
| `lazyComponent`, `lazyListener` | `@dashnex/core` 1.21.0 |
| `./pages` entry, `ssr: true`, `core.page_resolve` | `@dashnex/core` 1.20.0, `@dashnex/system` 1.19.0, `@dashnex/types` 1.10.0, app template 1.1.3 |
| `waitUntil`, `context.waitUntil` | `@dashnex/core` 1.11.0 |
| `core.route_resolve` | `@dashnex/core` 1.12.0 |
| `emit(…, { throwOnError: true })`, `EventListenerError` | `@dashnex/core` 1.19.0 |
| `formatDate`, `formatTime`, `formatDateTime` | `@dashnex/core` 1.22.0 |
| 409 / 400 for constraint errors inside `db.batch()` | `@dashnex/core` 1.22.4 |
| Server `getTranslations` in API routes, listeners, cron, queues | `@dashnex/core` 1.15.0 |
| `getDefaultLocale()` | `@dashnex/core` 1.16.0 |
| `auth.locale_changed` (client switch event) | `@dashnex/core` 1.17.0 + `@dashnex/system` 1.18.2 |
| `getMenu().refresh()` (`getMenu` from `@dashnex/system/client`, not the one in `@dashnex/core/client`) | `@dashnex/system` 1.15.0 |
| `setOption(…, { serverOnly: true })` | `@dashnex/system` 1.16.0 |
| `sitemap` on `ModuleConfig` | `@dashnex/types` 1.9.0, `@dashnex/system` 1.18.0 |
| `resolveUserLocale()` | `@dashnex/auth` 1.12.0 |
| Own route guards (one that throws refuses the request) | `@dashnex/auth` 1.16.2 |

## dashnex.json

Required in every module, even if it is `{}` — it is the discovery marker. It is spread into both `ModuleConfig`s (`...dashnexConfig`), so its keys become config fields; the build also reads `bindings` and `schedules` from it directly.

```jsonc
{
  "roles": {
    "acme_crm:write": ["acme_crm:read"],
    "acme_crm:read": []
  },
  "env": ["ACME_CRM_WEBHOOK_URL"],
  "bindings": {
    "ACME_CRM_FILES": { "type": "STORAGE", "description": "Deal attachments" },
    "ACME_CRM_JOBS": { "type": "QUEUE", "description": "Import jobs" }
  },
  "schedules": ["*/15 * * * *"],
  "canResell": true,
  "variables": [
    { "name": "seats", "description": "Users who can work with deals", "defaultValue": 3, "pattern": "^[1-9][0-9]*$" },
    { "name": "plan_theme", "description": "Pipeline theme", "defaultValue": "light", "options": ["light", "dark"] }
  ]
}
```

| Key | Type | Meaning |
|---|---|---|
| `roles` | `Record<role, inheritedRoles[]>` | Roles this module adds to the app-wide hierarchy, merged across modules. Name them `<namespace>_<address>:<action>` (`acme_crm:read`), so two modules of one developer don't share a role by accident. Owners and admins don't get them automatically: see [auth.md](auth.md#module-roles). |
| `env` | `string[]` | Environment variables the module reads. Informational: values come from the app environment; provide a fallback for optional ones. Per-business secrets entered by the admin belong in `serverOnly` options ([bindings.md](bindings.md#environment-variables-and-secrets)). |
| `bindings` | `Record<NAME, { type, description? }>` | Platform resources: `DB`, `STORAGE`, `QUEUE`, `OBJECT`, `AGENT`, `WORKER`, and connector types `SERVICE`, `AI`, `RAG`, `BROWSER`, `EMAILS`. Names must be unique across all modules (the build fails on a clash): prefix them. For `OBJECT` and `AGENT` the name must equal the class name exported from `src/worker.ts` (`"AcmeCrmPresence"`). See [bindings.md](bindings.md). |
| `schedules` | `string[]` (cron) | Cron triggers; the app calls the named export `scheduled` of your `./worker` entry. Strings only: the `{ cron, handler }` form is for the app's own `dashnex.json`. See [schedules.md](schedules.md). |
| `canResell` | `boolean` | Lists the module in `@dashnex/products` as a **Resellable** product type, so a business can sell access to it. |
| `variables` | `{ name, description?, defaultValue?, pattern?, options? }[]` | Per-plan limits/settings, set by the business for each product variant. See [Variables](#variables). |

`KV` is not a supported binding type (old docs listed it); there is no generated KV namespace.

### Variables

- **`pattern` is a regular expression tested as is**, so anchor it: `[0-9]+` also accepts `abc1`.
- **For a number, use exactly `"^[1-9][0-9]*$"`.** Only a variable with this exact pattern gets the numeric options in the variant form (such as a reset period). It doesn't accept `0`.
- Use `options` for a fixed list of values; the business picks one.
- Read the values the buyer has with `getEntitlements()` from `@dashnex/products`. The two entries differ:

```ts
// Server: the user comes first
import { getEntitlements } from '@dashnex/products'
const vars = await (await getEntitlements()).getVariables(user, { module: '@acme/crm' })

// Browser: the signed-in user
import { getEntitlements } from '@dashnex/products/client'
const vars = await (await getEntitlements()).getVariables({ module: '@acme/crm' })
```

- The result adds up all active entitlements: numbers are **summed** (`{ seats: 8 }` for plans of 3 and 5), other values are collected in an array (`{ plan_theme: ['dark'] }`).
- A variable the buyer has no entitlement for is missing from the result. When the business sells no product for the module, the call throws (404). Decide what applies then, usually your `defaultValue`.
- Enforce limits on the server; the browser value is only for display. `@dashnex/products` must be a peer dependency, optional if the module also works without it.

## ModuleConfig

From `@dashnex/types` (1.10). Both entries default-export one; fields not listed for an entry are ignored there.

```ts
interface ModuleConfig {
  name: string                 // from package.json
  version: string              // from package.json
  description?: string
  roles?: Record<string, string[]>            // from dashnex.json
  env?: string[]                              // from dashnex.json
  bindings?: Record<string, ServiceBinding | ObjectBinding | AgentBinding>
  schedules?: string[]
  variables?: Variable[]
  canResell?: boolean
  routes?: Route[]             // server.ts — use AuthRoute[] (roles, guards)
  pages?: Page[]               // client.ts and the ./pages entry — use AuthPage[] (roles)
  listeners?: EventListenerConfig[]           // both; each entry registers on its own side
  locales?: Record<string, LocaleLoader>      // both, identical
  sitemap?: SitemapEntry[]     // server.ts
  widgets?: Widget[]           // old way — use a system.widgets_get listener
  menu?: MenuItem[]            // NOT rendered — use a system.menu_get listener (menu.md)
}
```

| Field | Entry | Reference |
|---|---|---|
| `routes` | server | [routes.md](routes.md) |
| `pages` | client; never in `server.ts` (the server reads the `./pages` entry) | [pages.md](pages.md) |
| `listeners` | server for server events, client for UI events (`system.menu_get`, `system.user_account_get`, …) | [events.md](events.md) |
| `locales` | **both** | [localization.md](localization.md) |
| `sitemap` | server | [pages.md](pages.md#seo-metadata-and-sitemap) |
| `menu` | — | Ignored by the current layout; see [menu.md](menu.md) |

## src/server.ts

```ts
import type { ModuleConfig } from '@dashnex/types'
import packageJson from '../package.json' with { type: 'json' }
import dashnexConfig from '../dashnex.json' with { type: 'json' }
import { routes } from './routes/index.js'
import { onContactCreated } from './listeners/contacts.contact-created.js'

// Public server API for other modules
export { getDeals, type DealCreatedContext } from './services/deal.service.js'
export { deals, type Deal, type NewDeal } from './models/deal.model.js'
export { dealSchema, type DealInput } from './schemas/deal.schema.js'

export default {
  name: packageJson.name,
  version: packageJson.version,
  description: packageJson.description,
  ...dashnexConfig,
  locales: {
    en: () => import('./locales/en.json'),
    es: () => import('./locales/es.json'),
    'es-419': () => import('./locales/es-419.json'),
    pt: () => import('./locales/pt.json'),
  },
  routes,
  listeners: [{ event: 'contacts.contact_created', handler: onContactCreated }], // needs @dashnex/contacts as a peer
} as ModuleConfig
```

- Never import React components, `@dashnex/*/client` entries or browser-only code here, and don't add `pages`.
- Re-export models, services, schemas and event context types other modules may import. Export all models.

## src/client.ts

```ts
import { lazyComponent } from '@dashnex/core/client'
import type { ModuleConfig } from '@dashnex/types'
import packageJson from '../package.json' with { type: 'json' }
import dashnexConfig from '../dashnex.json' with { type: 'json' }
import { pages } from './pages/index.js'
import { onMenuGet } from './listeners/system.menu-get.js'

// Public client API for other modules
export const DealPicker = lazyComponent(() => import('./components/DealPicker.js').then((m) => m.DealPicker))

export default {
  name: packageJson.name,
  version: packageJson.version,
  description: packageJson.description,
  ...dashnexConfig,
  locales: {
    en: () => import('./locales/en.json'),
    es: () => import('./locales/es.json'),
    'es-419': () => import('./locales/es-419.json'),
    pt: () => import('./locales/pt.json'),
  },
  pages,
  listeners: [{ event: 'system.menu_get', handler: onMenuGet }],
} as ModuleConfig
```

- Never import server-only code here (`@dashnex/core` server entry, models, services, `node:*`). Client code calls the module's API through client services ([ui.md](ui.md#data-fetching)).
- Add `'use client'` at the top of component files, not of `client.ts`.
- Everything imported here is downloaded on every page of the app. Load page components with `lazyComponent` in `pages/index.tsx`, and listeners for a single screen with `lazyListener` ([lazy-modules.md](lazy-modules.md)). Export components for other modules as `lazyComponent`s too.

## Other entry points: worker, commands, public assets

| Entry | Source | Built to | Loaded by |
|---|---|---|---|
| Worker | `src/worker.ts`: `export async function scheduled(event, env, ctx)`, `export default { queue }`, Durable Object classes | `dist/worker.js` (add `worker` to Vite `build.lib.entry` and `exports["./worker"]`) | Generated app worker. [schedules.md](schedules.md), [queues.md](queues.md) |
| CLI commands | `src/commands/index.ts` (`CliCommandConfig[]`) | `dist/commands/index.js` (add `'commands/index': resolve(import.meta.dirname, 'src/commands/index.ts')` to `build.lib.entry`; the key must be `commands/index`, since `commands` builds `dist/commands.js`, which the CLI doesn't find; no `exports` entry needed) | `dashnex` CLI by file path. [cli.md](cli.md#adding-cli-commands-to-a-module) |
| Static files | `public/<namespace>/…` | published as is | Copied into the app's `public/` root on build, **overwriting** files with the same name — always nest under a folder named after your module (`public/acme-crm/logo.svg` → `/acme-crm/logo.svg`). |

The module template's `vite.config.ts` builds `server`, `client` and `pages/index` only; add the other entries when you need them.

## The app's own config

An app is registered as module `app`:

- `src/server.ts` / `src/client.ts` default-export a `ModuleConfig` (app routes, pages, listeners, `locales`). The app's `locales` keys decide the languages users can pick ([localization.md](localization.md#choosing-the-languages-application)).
- The app's `dashnex.json` declares app-level bindings and schedules (object form `{ "cron": "0 * * * *", "handler": "<import path relative to src/dashnex/>" }`, see [schedules.md](schedules.md)).
- `package.json` `dashnex.version` is the app template version compared against modules' `minAppVersion`.
- `src/dashnex/` is generated by `dashnex build` — never edit it.

## Checklist

- [ ] `dashnex.json` exists (even `{}`) and is in `files`
- [ ] `exports` has `.`, `./client` and, with pages, `./pages`; `./worker` if schedules/queues/Durable Objects are declared
- [ ] `dashnex.minAppVersion` is valid semver; platform features are covered by `peerDependencies` minimums
- [ ] Platform libraries are peers, not `dependencies`; no install scripts
- [ ] Variable patterns are anchored; numbers use exactly `^[1-9][0-9]*$`
- [ ] Roles and binding names are prefixed with the module namespace
- [ ] `locales` declared identically in `server.ts` and `client.ts`
- [ ] Menu items come from a `system.menu_get` listener, not `menu:`
- [ ] Page paths in `src/pages/index.tsx` are string literals; `public/` files sit in a module-named folder
