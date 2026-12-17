# Routes

Read before you add or change an API endpoint: route shape, paths and params, roles and guards,
handler signature, request context, response and error format, CORS, and addresses decided at runtime.

## Contents

- [Route definition](#route-definition)
- [Paths](#paths)
- [Path params and matching](#path-params-and-matching)
- [Roles and guards](#roles-and-guards)
- [Handlers and request context](#handlers-and-request-context)
- [Responses](#responses)
- [Errors](#errors)
- [Request lifecycle](#request-lifecycle)
- [CORS](#cors)
- [Addresses you can't register up front: core.route_resolve](#addresses-you-cant-register-up-front-coreroute_resolve)
- [Background work after the response](#background-work-after-the-response)
- [Checklist](#checklist)

## Route definition

Routes are an `AuthRoute[]` on the **server** `ModuleConfig` (`src/routes/index.ts` → `routes` in `src/server.ts`).

```ts
// src/routes/index.ts
import type { AuthRoute } from '@dashnex/types'
import { RateLimitGuard } from '@dashnex/auth'
import { listDeals, getDeal, createDeal, updateDeal, deleteDeal, importDeals, submitLead } from './deal.js'

export const routes: AuthRoute[] = [
  { path: '/api/acme/crm/deals', methods: ['GET'], roles: ['acme_crm:read'], handler: listDeals },
  { path: '/api/acme/crm/deals', methods: ['POST'], roles: ['acme_crm:write'], handler: createDeal },
  { path: '/api/acme/crm/deals/import', methods: ['POST'], roles: ['admin'], handler: importDeals },
  { path: '/api/acme/crm/deals/:id', methods: ['GET'], roles: ['acme_crm:read'], handler: getDeal },
  { path: '/api/acme/crm/deals/:id', methods: ['PATCH'], roles: ['acme_crm:write'], handler: updateDeal },
  { path: '/api/acme/crm/deals/:id', methods: ['DELETE'], roles: ['acme_crm:write'], handler: deleteDeal },
  {
    path: '/api/acme/crm/leads',
    methods: ['POST'],
    roles: [],
    guards: [RateLimitGuard({ scope: 'acme-crm-lead', max: 10, windowSec: 60 })],
    cors: true,
    handler: submitLead,
  },
]
```

| Field | Type | Meaning |
|---|---|---|
| `path` | `string` | URL pathname pattern. See [Paths](#paths). |
| `methods` | `string[]` | HTTP methods, case-insensitive. A route with an empty list is skipped. `HEAD` is not implied by `GET`. |
| `handler` | `(request, params, context) => unknown` | See [Handlers](#handlers-and-request-context). |
| `roles` | `string[]` | Signed-in user must have one of these roles (with inheritance). Omitted or `[]` = no role check. |
| `guards` | `Guard<AuthContext>[]` | Extra checks run in order after the role check. |
| `cors` | `boolean \| string \| string[]` | Cross-origin access. See [CORS](#cors). |

`Route` (from `@dashnex/types`) has only `path`, `methods`, `handler`, `cors`; `roles`/`guards` come from `AuthRoute` and are enforced by `@dashnex/auth` — declare it in `peerDependencies`.

## Paths

- Put every route under the module namespace: `/api/<namespace>/<entity>…` — `@acme/crm` → `/api/acme/…` (e.g. `/api/acme/crm/deals`); `@dashnex/<address>` → `/api/<address>/…`. Marketplace review rejects unnamespaced paths ([../../dashnex-module-review/references/marketplace-rules.md](../../dashnex-module-review/references/marketplace-rules.md#namespace)).
- REST shape (from the [Style Guide](style-guide.md#rest-api-design)):

  ```
  GET    /api/<ns>/<entity>?filter=…          list
  GET    /api/<ns>/<entity>/:id               get one
  GET    /api/<ns>/<entity>/:id/<relation>    related list
  POST   /api/<ns>/<entity>                   create
  PUT    /api/<ns>/<entity>/:id               full update   (PATCH for partial)
  DELETE /api/<ns>/<entity>/:id               delete
  DELETE /api/<ns>/<entity>                   bulk delete (ids in body) — not POST …/bulk/delete
  POST   /api/<ns>/<entity>/:id/duplicate     non-CRUD action: verb suffix allowed
  ```

- Routes are not limited to `/api`: the worker asks the router first for **every** request, so a route on a page path (`/admin/…`) hides that page. Keep routes under `/api/`; for addresses that must live outside it use [`core.route_resolve`](#addresses-you-cant-register-up-front-coreroute_resolve).
- Same method + path in two modules: the module registered later replaces the earlier one silently.

## Path params and matching

| Pattern | Matches | `params` |
|---|---|---|
| `/api/ns/deals/:id` | `/api/ns/deals/42` | `{ id: '42' }` |
| `/api/ns/deals/[id]` | same as `:id` | `{ id: '42' }` |
| `/api/ns/files/[...path]` | `/api/ns/files/a/b.png` (spread, last segment only) | `{ path: 'a/b.png' }` |
| `/api/ns/img/[id].png`, `/api/ns/img/:id.png` | `/api/ns/img/42.png` | `{ id: '42' }` |
| `/api/ns/x/pre-[id]-suf` | `/api/ns/x/pre-42-suf` | `{ id: '42' }` |

Matching rules (`Router.findRoute`):

1. Exact `method:path` match first.
2. Otherwise every pattern for that method is tried and the one with the **most literal segments** wins (`/deals/:id/notes` beats `/deals/:id`). Order in the array does not matter for routes; keeping fixed paths before parameterized ones is still the readable convention.
3. A **trailing** `:param`/`[param]` also swallows extra segments: `/api/ns/deals/:id` matches `/api/ns/deals/42/notes` with `id = '42/notes'` if no more specific route exists for that method. Validate ids in the service (Zod) so such values fail cleanly.
4. Values are **not URL-decoded**: call `decodeURIComponent` yourself when a param may contain encoded characters.
5. No match → `core.route_resolve`, then the app (vinext). An unknown `/api/...` path ends in a plain-text `404 Not Found`, not JSON; any other path in the app's pages.

Query strings are not params: read them from `new URL(request.url).searchParams`.

## Roles and guards

Enforced by `@dashnex/auth`'s `core.params` listener before your handler runs:

1. `roles` non-empty → the user is loaded from the `Authorization: Bearer` token (no/invalid → **401** `{ success: false, error: 'Unauthorized' }`), then `hasRole(user, roles)` (fail → **403** `Forbidden`). `context.user` is set.
2. Each guard runs in order; a falsy result → **403** `Forbidden`, unless the guard set `context.response` (e.g. `RateLimitGuard` → 429).
3. No `roles` and no `guards` → public.

| Value | Who passes |
|---|---|
| `['admin']` | admins and owners (`owner` inherits `admin`) |
| `['user']` | any signed-in user (admins/owners inherit `user`) |
| `['acme_crm:write']` | users holding that module role (or one that inherits it) |
| `[]` / omitted | everyone, including anonymous visitors |

A guard is `(context: AuthContext) => Promise<boolean | CoreContext>` — **not** `(request, route, params)` as old docs showed. It gets `context.request`, `context.route`, `context.params`, and `context.user` only when the route has `roles`.

```ts
// src/guards/owns-deal.guard.ts
import type { AuthContext, Guard } from '@dashnex/types'
import { getDeals } from '../services/deal.service.js'

export const OwnsDealGuard: Guard<AuthContext> = async (context) => {
  try {
    const deal = await (await getDeals()).findDealById(context.params?.id ?? '')

    return deal?.ownerId === context.user?.id ? context : false
  } catch (error) {
    console.error('OwnsDealGuard failed', error)

    return false
  }
}
```

- **A guard must never throw.** The event bus catches listener errors, so a throwing guard is skipped and the handler runs (fails open).
- Don't repeat the route's role check inside the handler.
- Built-in guards (`RateLimitGuard`, `SecondFactorGuard`, `FeatureGuard`), roles and `hasRole`: [auth.md](auth.md). Rate limits for public routes: [abuse-protection.md](abuse-protection.md).

## Handlers and request context

```ts
// src/routes/deal.ts
import type { AuthContext } from '@dashnex/types'
import { getDeals } from '../services/deal.service.js'

export async function listDeals(request: Request) {
  const query = Object.fromEntries(new URL(request.url).searchParams)
  const service = await getDeals()

  return service.filterDeals(query)            // service validates with Zod
}

export async function getDeal(_request: Request, { id }: { id: string }) {
  const service = await getDeals()

  return service.getDealById(id)               // throws HttpError(404) when missing
}

export async function createDeal(request: Request, _params: Record<string, string>, context: AuthContext) {
  const body = await request.json()
  const service = await getDeals()

  return { data: await service.createDeal(context.user!, body), status: 201 }
}
```

- Signature: `(request: Request, params: Record<string, string>, context: CoreContext | AuthContext)`. Type params explicitly (`{ id }: { id: string }`), never `any`.
- `context` is the shared per-request object: `request`, `route`, `params`, `user` (routes with `roles`), `waitUntil`, plus anything listeners added.
- Current user: `context.user` on routes with `roles`; elsewhere `await getUser(request)` from `@dashnex/auth` (`User | null`). See [auth.md](auth.md#current-user-on-the-server).
- From code that has no `context` parameter (a service called during the request): `getRequestContext()` from `@dashnex/core` returns the same object, or `undefined` outside a request (cron, queue, CLI).
- Body: `await request.json()`, `await request.formData()`, `await request.text()`. The body can be read once.
- Language of the requester: `const t = await getTranslations('<namespace>')` from `@dashnex/core` ([localization.md](localization.md#server-code-outside-a-page)).
- Handlers stay thin: parse input, call a service, return. No Zod, no DB queries, no business logic, no `try/catch` ([style-guide.md](style-guide.md#route-handlers-routes)).

## Responses

Return a plain value; `@dashnex/core`'s `core.response` listener turns it into JSON `{ success, data, error }`:

| Handler returns | HTTP | Body |
|---|---|---|
| `deal` (object without the keys below), array, string, number | 200 | `{ success: true, data: deal }` |
| `undefined` / nothing | 200 | `{ success: true }` |
| `{ data: deal, status: 201 }` | 201 | `{ success: true, data: deal }` |
| `{ success: true }` | 200 | `{ success: true, data: { success: true } }` |
| `{ data: { removed: 3 } }` | 200 | `{ success: true, data: { removed: 3 } }` |
| `{ success: false, error: 'msg' }` | 400 | `{ success: false, error: 'msg' }` |
| a `Response` | as is | as is (streams, files, redirects, custom headers) |

Don't return `{ status: 204 }` (older style guides suggest it): the listener builds a JSON body, and a 204 response with a body throws, so the request fails. Return nothing (200 `{ success: true }`) or `new Response(null, { status: 204 })`.

- The listener looks at the **top-level keys** of what you return: a numeric `status` sets the code, `data` is unwrapped, `error` marks a failure, `success: false` without `status` gives 400, and `success` in the body is `status` in 200–299. If an entity has any of these keys itself (a numeric `status` column, a `data` field), wrap it: `return { data: entity }`.
- Throw `HttpError` for failures instead of returning `{ error, status }` ([Errors](#errors)).
- Return full entities; don't hand-pick columns ([style-guide.md](style-guide.md#return-types)).
- Never return secrets (API keys, tokens, password hashes) — strip them in the service.
- Build a `Response` yourself only when you must (binary file, stream, redirect, webhook reply format): `return new Response(body, { headers: { 'Content-Type': 'text/csv' } })`.

## Errors

`@dashnex/core`'s `core.error` listener maps anything a handler throws:

| Thrown | HTTP | Body |
|---|---|---|
| `new HttpError('Deal not found', 404)` (`@dashnex/core`) | the given status (default 500) | `{ success: false, error: 'Deal not found' }` |
| `ZodError` | **422** | `{ success: false, error: '<first issue message>', errors: [{ field: 'a.b', message }] }` |
| D1 `UNIQUE constraint failed` | 409 | `A record with this value already exists` |
| D1 `NOT NULL` / `FOREIGN KEY constraint failed` | 400 | generic message |
| other database error | 500 | `Internal Server Error` (since `@dashnex/core` 1.10.2) |
| anything else | 500 | `Internal Server Error` (plain text) |

The module template's AGENTS.md says Zod errors give 400 — the code answers **422** with a per-field `errors` array; clients should read both. Write user-facing messages in your Zod schemas and translate them ([localization.md](localization.md)).

## Request lifecycle

For a request a route handles (all server events; listeners registered in `server.ts`):

```
core.request          context: { request }            set context.response to answer early
core.route_resolve    only when no registered route matches (see below)
core.route            context.route is known (CORS preflight answers here)
core.params           context.params extracted; @dashnex/auth enforces roles + guards (priority 100)
handler               (skipped if a listener already set context.response)
core.error            on throw; set context.response to override the 500
core.response         plain values → JSON; CORS headers added
```

Listener rules, priorities and the public events: [events.md](events.md). Don't do heavy work in `core.request`/`core.route`; they run for every API call.

## CORS

Browsers on other origins (embedded widgets, opt-in forms on other sites) need `cors`:

| `cors` | `Access-Control-Allow-Origin` |
|---|---|
| `true` or `'*'` | `*` |
| `'https://shop.example.com'` | that origin, only when it matches |
| `['https://a.com', 'https://b.com']` | the request's origin when listed |

Preflight `OPTIONS` is answered with 204 by core. Allowed request headers are only `Content-Type`, so cross-origin calls can't send `Authorization`: CORS routes are effectively public — give them `roles: []`, a rate limit and a form token ([abuse-protection.md](abuse-protection.md)).

## Addresses you can't register up front: core.route_resolve

Since `@dashnex/core` 1.12.0 (declare `"@dashnex/core": ">=1.12.0"`). Routes are registered once at startup. When the address depends on data or a setting (a blog at a prefix the owner chooses, a page per slug at the site root), listen to `core.route_resolve` instead of changing the router.

```ts
// src/listeners/core.route-resolve.ts
import type { RouteResolveContext } from '@dashnex/core'
import { blogPage } from '../routes/blog-public.js'
import { cachedSettings } from '../services/settings.cache.js'

export async function onRouteResolve(ctx: RouteResolveContext) {
  if (ctx.method !== 'get' && ctx.method !== 'head') return

  const { prefix } = cachedSettings()          // from memory, no database call
  const base = `/${prefix}`
  if (ctx.path !== base && !ctx.path.startsWith(`${base}/`)) return

  ctx.route = { path: `${base}/[...path]`, methods: ['GET', 'HEAD'], roles: [], handler: blogPage }
}

// server.ts → listeners: [{ event: 'core.route_resolve', handler: onRouteResolve }]
```

- Fires only when no registered route matches — that includes **every app page request**. Answer from memory, return early for paths you don't own, never call the database or network on the way.
- `ctx` has `request`, `path` (pathname, not decoded), `method` (lower case). Set `ctx.route`; the first listener to set it wins (order with `priority`). Params come from `ctx.route.path`; roles, guards and the normal lifecycle apply.
- Claim only addresses you own; never `/api`, `/admin`, sign-in pages or `/uploads`.
- Never call `getRouter().registerRoutes(...)` at runtime or render the app's pages yourself.

## Background work after the response

`waitUntil(promise)` from `@dashnex/core` (or `context.waitUntil`) keeps the worker alive ~30 s after the response is sent; since `@dashnex/core` 1.11.0. Use it for notifications, forwarding, cache warming; use a [queue](queues.md) for longer or retryable work. Work neither awaited nor passed to `waitUntil` is cancelled. Details: [best-practices.md](best-practices.md#background-work-waituntil).

## Checklist

- [ ] Path is `/api/<namespace>/…`, RESTful, standard methods for CRUD
- [ ] Every non-public route has `roles`; public ones have a rate limit (and CORS only if embedded elsewhere)
- [ ] Guards are in `src/guards/`, catch their own errors, return `false` or the context
- [ ] Handler params are typed; handler only parses, calls a service, returns
- [ ] Plain return values; `HttpError` for known failures; no `try/catch` in handlers
- [ ] Entities with `status`/`data`/`error`/`success` keys are wrapped in `{ data }`
- [ ] No secrets in responses; `@dashnex/auth` (and `@dashnex/core` minimum for features used) in `peerDependencies`
