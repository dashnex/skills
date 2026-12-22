# Bindings, Options and Secrets

How an app or module declares platform resources (database, file storage, queues, Durable Objects, connector services) in `dashnex.json`, reads them with `getBinding()`, stores settings with the options API, and reads environment variables and secrets. Read before adding any resource or setting.

## Contents

- [Declaring bindings](#declaring-bindings)
- [Binding types](#binding-types)
- [Reading a binding: `getBinding()`](#reading-a-binding-getbinding)
- [Bindings the platform already provides](#bindings-the-platform-already-provides)
- [DB](#db) · [STORAGE](#storage) · [QUEUE](#queue) · [OBJECT and AGENT](#object-and-agent-durable-objects) · [Connector bindings](#connector-bindings-service-ai-rag-browser-emails)
- [Inspecting bindings and `wrangler.jsonc`](#inspecting-bindings-and-wranglerjsonc)
- [Options (settings storage)](#options-settings-storage)
- [Environment variables and secrets](#environment-variables-and-secrets)

## Declaring bindings

Every module (and the app itself) has a `dashnex.json` at its root. Bindings go under `bindings`, keyed by the binding name:

```json
{
  "bindings": {
    "ACME_CRM_FILES": { "type": "STORAGE", "description": "Contact attachments" },
    "ACME_CRM_SYNC_QUEUE": { "type": "QUEUE", "description": "Background sync jobs" }
  }
}
```

Rules:

- **Binding names are global.** All modules and the app share one namespace. `dashnex build` (and `dashnex bindings`) fails with `Binding "X" is declared by both A and B` on a collision (since `@dashnex/core` 1.9.0). Prefix every name with your namespace and module address in UPPER_SNAKE_CASE (`ACME_CRM_FILES`, not `FILES`).
- Always add a `description` — it is shown in `dashnex bindings` and to the business.
- The platform provisions one resource per binding **per application**. Never hard-code resource IDs; always resolve with `getBinding(name)`.
- `dashnex.json` is read as JSONC (comments allowed). Ship it in the package `files` list (the module template already does).
- After changing bindings run `dashnex build` (regenerates `src/dashnex/*`) and redeploy the app.

## Binding types

| `type` | Resource | How code uses it | Notes |
|---|---|---|---|
| `DB` | SQLite (D1) database | `drizzle(await getBinding('X'))` | Rarely needed — use the shared `CORE_DB` via `getDatabase()`. See [database.md](database.md). |
| `STORAGE` | Object storage bucket | `await getBinding('X')` → `R2Bucket` | Files, exports, raw blobs. |
| `QUEUE` | Message queue (one per binding per app) | producer: `await getBinding('X')`; consumer: `./worker` | See [queues.md](queues.md). |
| `OBJECT` | Durable Object namespace | class exported from `./worker` under the binding name | Stateful objects, WebSocket hubs. |
| `AGENT` | AI agent (Durable Object) | class exported from `./worker` | See [ai.md](ai.md). |
| `AI` | AI inference (connector) | `await getBinding('X')` | See [ai.md](ai.md). |
| `RAG` | Managed search/RAG (connector) | `await getBinding('X')` | See [ai.md](ai.md). |
| `BROWSER` | Headless browser (connector) | `await getBinding('X')` | See [browser.md](browser.md). |
| `SERVICE`, `EMAILS` | DashNex platform services (connector) | via the owning module's API | Declared by platform modules (e.g. `EMAILS` by `@dashnex/core`); use `getMailer()` / module APIs instead of the raw binding. |
| `WORKER` | The app's own worker | — | Declared by `@dashnex/core` only. |

- **`KV` is not a supported type.** Older docs listed it; nothing in the build or deploy path provisions it (`BindingType` in `@dashnex/types` has no `KV`). Use a DB table or the [options API](#options-settings-storage) instead.
- `@dashnex/types` exports `BindingType`, `ServiceBinding`, `ObjectBinding`, `AgentBinding`. Its `BindingType` union lists `AGENT | OBJECT | WORKER | AI | RAG | DB | QUEUE | STORAGE`; the build additionally accepts the connector types `SERVICE`, `BROWSER`, `EMAILS`.

## Reading a binding: `getBinding()`

```ts
import { getBinding } from '@dashnex/core'

const bucket = (await getBinding('ACME_CRM_FILES')) as R2Bucket
await bucket.put(`contacts/${contact.id}/avatar.png`, bytes, { httpMetadata: { contentType: 'image/png' } })
```

- `getBinding(name)` is **async** — always `await` it. (Old docs showed a synchronous call; that is wrong.)
- **Always use `getBinding`, never `env.X`, `this.env.X` or `import { env } from 'cloudflare:workers'`.** `getBinding` routes connector bindings through the DashNex gateway when the app runs outside DashNex hosting (local `dashnex dev`, self-hosted), and pins Durable Object namespaces to the app's data region (EU/US) since `@dashnex/core` 1.13.0. Direct `env` access bypasses both.
- **Call it per request; don't cache the result across requests.** Through the gateway every call returns a new object whose connection belongs to the request that first used it.
- Over the gateway, `Map` values are not supported in arguments or return values — use plain objects/arrays.
- Server-side only (routes, services, listeners, `scheduled`/`queue` handlers). Never import `@dashnex/core` server entry into client components.
- Type the result yourself (`as R2Bucket`, `as Queue<MyJob>`); add `@cloudflare/workers-types` to `devDependencies` for the types.

## Bindings the platform already provides

`@dashnex/core` declares these in its own `dashnex.json`; every app has them. Don't redeclare them.

| Name | Type | Use through |
|---|---|---|
| `CORE_DB` | `DB` | `getDatabase()` from `@dashnex/core` (Drizzle) |
| `CORE_UPLOADS` | `STORAGE` | `@dashnex/system` uploads (`Upload` component, `/api/uploads/:key`) |
| `EMAILS` | `SERVICE` | `getMailer()` from `@dashnex/core` |
| `RealtimeHub` | `OBJECT` | `getRealtime()` — see [realtime.md](realtime.md) (class `RealtimeHub_<env>` outside live since core 1.13.1) |
| `WORKER` | `WORKER` | internal |

Other platform modules declare their own (e.g. `@dashnex/emails` declares `EMAILS_BROADCAST_QUEUE` and `EMAIL_STORAGE`). Run `dashnex bindings` to see everything in an app.

## DB

Use the shared database: define Drizzle tables in your module and ship migrations ([database.md](database.md)). `getDatabase()` always returns `CORE_DB`. Declare a separate `DB` binding only when data must be physically separate; then:

```ts
import { drizzle } from 'drizzle-orm/d1'
import { getBinding } from '@dashnex/core'

const db = drizzle(await getBinding('ACME_CRM_DB'))
```

`dashnex db migrate` only ever migrates `CORE_DB`: nothing creates or updates tables in a separate database, so your module must do it. `db execute [db]` and `db export [db]` take its binding name (default `CORE_DB`).

## STORAGE

An object bucket with the standard `R2Bucket` API: `put(key, body, opts)`, `get(key)` (→ `R2ObjectBody | null`, read with `.arrayBuffer()`, `.text()`, `.body`), `head(key)`, `delete(key | keys[])`, `list({ prefix, cursor, limit })`.

```ts
import { getBinding } from '@dashnex/core'

export async function getCrmStorage(): Promise<R2Bucket> {
  return (await getBinding('ACME_CRM_FILES')) as R2Bucket
}

const object = await (await getCrmStorage()).get(key)
if (!object) throw new HttpError('File not found', 404)
return new Response(object.body, { headers: { 'content-type': object.httpMetadata?.contentType ?? 'application/octet-stream' } })
```

- Wrap access in one service function (as above) so tests can mock it.
- Namespace keys by entity (`contacts/<id>/…`); never use user-supplied strings as raw keys without validation.
- Serve files through your own route with an access check; buckets are not public.

## QUEUE

Declare a `QUEUE` binding, send with `(await getBinding(name)).send(body)`, and consume in the module's `./worker` entry. Queue bindings always use the app's own queue (a local queue in `dashnex dev`) and are never routed through the gateway (since `@dashnex/core` 1.11.1). Full guide: [queues.md](queues.md).

## OBJECT and AGENT (Durable Objects)

```json
{ "bindings": { "AcmeCrmPresence": { "type": "OBJECT", "description": "Per-account presence state" } } }
```

```ts
// src/worker.ts — the exported class name MUST equal the binding name
import { DurableObject } from 'cloudflare:workers'

export class AcmeCrmPresence extends DurableObject {
  async fetch(request: Request) { /* ... */ return new Response('ok') }
}
export default {}
```

- `dashnex build` emits `export { AcmeCrmPresence } from '<your-package>/worker'` into the generated `src/dashnex/worker.ts`. Your package must expose `./worker` (see [queues.md](queues.md#build-setup-for-the-worker-entry)).
- **Environment-specific class names (since `@dashnex/core` 1.13.1).** Outside the live environment the build exports the class under an environment suffix — `APPLICATION_ENV=qa` gives `export { AcmeCrmPresence as AcmeCrmPresence_qa } from '<your-package>/worker'` — and the deploy uses the same class name, so a QA app and a live app with the same address never share or clash over Durable Object (realtime, agent) state. Live (or unset `APPLICATION_ENV`) keeps plain names. The binding name stays `AcmeCrmPresence`: keep exporting the class under the binding name and never write the suffixed name in code. `APPLICATION_ENV` must be lowercase letters/digits, otherwise `dashnex build` stops with `APPLICATION_ENV "…" cannot suffix a Durable Object class name`.
- Get the namespace with `await getBinding('AcmeCrmPresence')`, then `ns.get(ns.idFromName(key))`.
- `ObjectBinding` also accepts migration flags: `delete`, `rename`, `fromClass`, `transfer` (for renaming or removing a class later). Never rename or delete a class without them — stored state is lost.
- `AGENT` works the same way for AI agents; see [ai.md](ai.md).

## Connector bindings (`SERVICE`, `AI`, `RAG`, `BROWSER`, `EMAILS`)

Connector bindings are DashNex-hosted services. On DashNex hosting they are plain bindings; in `dashnex dev` and self-hosted apps `getBinding()` reaches them through the DashNex gateway.

- **Calls from `dashnex dev` are real and billed** (real AI usage, real emails, real charges). Use test data.
- `dashnex dev` needs a CLI session for the app's business (`dashnex login` in the app folder); `dashnex dev` and `dashnex app pull` set up the app session from it. Without it, connector calls are disabled and the dev server prints `Connector calls are disabled: …`.
- Queue messages, payment webhooks and inbound email are delivered to the **deployed** app, not to your local server.
- `DASHNEX_TOKEN_URL` and `DASHNEX_APP_KEY` are reserved variables set by the CLI; never set them yourself.

## Inspecting bindings and `wrangler.jsonc`

```bash
dashnex bindings          # table of every binding in the app + modules
dashnex bindings --json   # merged JSON, including a "schedules" array
```

`wrangler.jsonc` in the app root is **generated by the platform** and written by `dashnex app pull`; it is never pushed (`app push` always excludes it). Do not edit it and do not tell users to add bindings there — declare them in `dashnex.json`.

## Options (settings storage)

`@dashnex/system` provides an app-wide key → value store (table `options`). Use it for module settings: feature toggles, chosen sender, third-party API keys. Values are **strings** — `JSON.stringify` structured data.

### Server

```ts
import { getOption, getManyOptions, setOption, deleteOption } from '@dashnex/system'

const apiKey = (await getOption('crmProviderApiKey'))?.value ?? ''
const [mode, region] = await getManyOptions(['crmSyncMode', 'crmRegion']) // same order, null when missing

await setOption('crmProviderApiKey', key, { serverOnly: true }) // create or update
await setOption('crmSyncMode', 'daily')                         // flags unchanged when omitted
```

| Function | Returns | Notes |
|---|---|---|
| `getOption(key)` | `Option \| null` | Ignores visibility flags (server code sees everything). |
| `getManyOptions(keys)` | `(Option \| null)[]` | Same order as `keys`. |
| `setOption(key, value, flags?)` | `Option` | Create or update. Flags change only when passed. |
| `createOption({ key, value, serverOnly?, adminOnly? })` | `Option` | Insert only. |
| `updateOption(key, value, flags?)` | `Option \| null` | Update existing. |
| `deleteOption(key)` | `boolean` | |
| `canAccessOption(option, user)` | `boolean` | Use in your own routes that return options. |

`Option` = `{ id, key, value, serverOnly, adminOnly, createdAt, updatedAt }`.

### Visibility flags (since `@dashnex/system` 1.16.0)

| Flag | Server code | Admins via `/api/options` / `useOptions()` | Everyone else |
|---|---|---|---|
| none | read + write | read + write | **read** |
| `adminOnly: true` | read + write | read + write | hidden |
| `serverOnly: true` | read + write | hidden | hidden |

- An option without flags is **readable by any visitor** through `GET /api/options?keys=…`. Store every secret (API keys, tokens, webhook secrets) with `{ serverOnly: true }`; store admin-only configuration with `{ adminOnly: true }`.
- Only server code can set flags. Options created through the API are public; API updates keep existing flags.
- Flags need `@dashnex/system` ≥ 1.16.0 — declare `"@dashnex/system": "^1.16.0"` (or higher) in `peerDependencies`, and the app must run `dashnex db migrate` after upgrading.

### Client

```tsx
'use client'
import { useOptions } from '@dashnex/system/client'

export function CrmSettingsForm() {
  const { use, put, isLoading } = useOptions()
  const { crmSyncMode } = use(['crmSyncMode']) // reactive; '' until loaded or when hidden
  return <Select value={crmSyncMode} onValueChange={(v) => put({ crmSyncMode: v })} disabled={isLoading} />
}
```

`put()` and `del()` require the admin role. Never write a secret through `useOptions().put()` — it creates a public option. Save secrets through your own admin route that calls `setOption(key, value, { serverOnly: true })`.

### Options sent with the page

Since `@dashnex/system` 1.21.0, the server `AuthPage` reads a few public options while it renders the page and sends them with it, so `useOptions()` has them at once and makes no `/api/options` request for them. `appName` and `appLogo` are always sent. When your browser code reads an option on **every** page load, add its key from a **server** listener:

```ts
// src/server.ts
import type { InitialOptionsGetContext } from '@dashnex/system'

listeners: [
  { event: 'system.initial_options_get', handler: (context: InitialOptionsGetContext) => void context.keys.push('crmBannerText') },
],
```

- Only public options are sent: `serverOnly` and `adminOnly` keys are left out and still load through the API for those allowed to read them.
- A key with no option arrives as `''` ("not set"), so `useOptions()` does not request it either.
- Code that reads options without `useOptions()` finds them in `globalThis.DASHNEX_INITIAL_OPTIONS` (`Record<string, string>`; `@dashnex/auth` ≥ 1.16.0 reads it). Only the first page load sets it; values saved later are in the `useOptions()` cache.
- Keep the list short: every key is read on every page. Options used only on some pages (settings forms, admin screens) stay on `useOptions()`.
- Declare `"@dashnex/system": "^1.21.0"` in `peerDependencies`. On older versions the listener never runs and `useOptions()` simply fetches the key.

### Key naming

Option keys are global across all modules. Prefix with your module address in camelCase (`crmSyncMode`, `emailsTransactionalSender`). Never reuse platform keys (`appName`, `appLogo`, …) for your own data; read them if you need branding.

## Environment variables and secrets

- Read env vars and secrets server-side with `const env = await getEnv()` (`@dashnex/core`), then `env.MY_VAR`.
- A module lists the env names it needs in `dashnex.json` → `env: ["ACME_CRM_PROVIDER_URL"]` (see [module-config.md](module-config.md)).
- Set secrets with the CLI (stored on the deployed worker, never in git): `dashnex secrets set ACME_CRM_PROVIDER_KEY <value>`; list with `dashnex secrets list`. A few names are reserved for DashNex connectors and are refused. See [cli.md](cli.md#secrets).
- Prefer `serverOnly` options for per-business secrets the admin enters in a settings page; use worker secrets for values the developer controls.
- Never put secrets in `NEXT_PUBLIC_*` variables — those are bundled into the browser.
- The app's `.env` is generated by the platform (`dashnex app pull`); don't edit it. Local overrides go in `.env.local` (gitignored).
