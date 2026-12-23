# External API endpoints

Read this when a module should expose its records or actions to other systems (Zapier/Make, the business's own backend, scripts) through the app's key-authenticated `/api/v1` API with OpenAPI docs, or when reviewing a module's existing endpoints.

## Contents

- How the External API works
- API keys and roles
- Registering endpoints
- Route fields
- Handlers, errors and responses
- Roles in dashnex.json
- OpenAPI and the Settings › API list
- Testing with curl
- Checklist

## How the External API works

`@dashnex/api` (a platform module installed in apps) serves every route other modules register, under `/api/v1`:

```
GET|POST|PUT|PATCH|DELETE /api/v1/<path>
Authorization: Bearer <api key>
```

Flow for each request whose path starts with `/api/v1` (`core.request` listener, priority 100):

1. On first use in a worker isolate, emit `api.routes_get`, prefix every pushed `path` with `/api/v1`, build the router and **cache it for the life of the isolate**.
2. Match the route. None → `404 {"message":"Not Found"}`; another method matches → `405`.
3. `ApiKeyAuthGuard`: validate the Bearer key (exists, inside its valid-from/valid-until dates, owner still exists). Fail → `401 {"message":"Missing or invalid API key"}`. On success `context.apiKey` = the key record and `context.user` = the key's owner.
4. `ApiKeyRolesGuard`: when the route has `roles`, the **key's** roles, limited by its owner's current role (see [API keys and roles](#api-keys-and-roles)), must satisfy one of them (with inheritance). Fail → `403 {"message":"Insufficient permissions"}`.
5. The route's own `guards`, in order. Any `false` → `403 {"message":"Forbidden"}`, even when the guard set its own `context.response`: `RateLimitGuard`'s 429 becomes a 403. Limit in the handler instead ([Rules](#handlers-errors-and-responses)).
6. Call `handler(request, params, context)` and serialize the result (see Handlers).

Every route, including `GET /api/v1/docs.json`, needs a valid key. A route with no `roles` is callable by any valid key, including one a member made for themselves.

**For servers only.** The API sends no CORS headers, so a page on another site can't call it, and a key must never be put in browser code.

Because routes are collected once per isolate, the `api.routes_get` listener must push the same routes every time: never branch on the request, the user or settings.

## API keys and roles

Keys are created in the app (owners and admins: Settings › API; other users: the account's API Keys tab, shown only when some endpoint is callable with self-service roles), or through `POST /api/v1/keys`. Stored as SHA-256 hashes; the raw key is shown once.

- Each key carries its own list of roles, chosen at creation. Route `roles` are checked against the **key's** roles: the owner's own roles never add to them.
- Since `@dashnex/api` 1.4.2 a key is also limited by its owner's current role, on every request. While the owner is an admin, all the key's roles count. For any other owner (also one who was an admin when the key was made) only roles that inherit `user:read` or `user:write` count; other routes answer `403`. The stored roles don't change, so the key works again if the owner becomes an admin again.
- Since `@dashnex/api` 1.5.0 a person's keys are deleted when their contact is erased or deleted (`contacts.contact_deleted`). Merging contacts deletes no keys.
- `context.apiKey.roles` in guards and handlers is that limited list. Check it, not the `api_keys` table.
- Admins can put any non-tier role on a key. Non-admin users can only put roles that inherit `user:read` or `user:write`.
- Tier roles (`owner`, `admin`, `user`, `user:write`, `user:read`, `guest`) can never be put on a key.
- Consequence: a route with `roles: ['admin']` can never be called. Always use module roles.

## Registering endpoints

```ts
// src/server.ts
import { onApiRoutesGet } from './listeners/api.routes-get.js'

export default {
  // ...
  listeners: [
    { event: 'api.routes_get', handler: onApiRoutesGet },
  ],
} as ModuleConfig
```

```ts
// src/listeners/api.routes-get.ts
import type { ApiRoutesGetContext } from '@dashnex/types'
import { z } from 'zod'
import { createDeal, deleteDeal, getDeal, listDeals, updateDeal } from '../api/deals.js'
import { dealResponseSchema, dealSchema, dealUpdateSchema } from '../schemas/deal.schema.js'

const errorSchema = z.object({ message: z.string() })
const tag = 'Acme CRM deals'

export async function onApiRoutesGet(context: ApiRoutesGetContext): Promise<void> {
  context.routes.push(
    {
      path: '/acme/crm/deals',
      methods: ['GET'],
      roles: ['acme_crm:read'],
      handler: listDeals,
      summary: 'List deals',
      description: 'Newest first.',
      tag,
      parameters: [
        { name: 'page', in: 'query', description: 'Page number, from 1' },
        { name: 'perPage', in: 'query', description: 'Items per page, default 50, max 100' },
        { name: 'stage', in: 'query', description: 'new | won | lost' },
      ],
      responses: { 200: z.object({ deals: z.array(dealResponseSchema), total: z.number() }), 422: errorSchema },
    },
    {
      path: '/acme/crm/deals',
      methods: ['POST'],
      roles: ['acme_crm:write'],
      handler: createDeal,
      summary: 'Create deal',
      description: 'Only contactId and title are required.',
      tag,
      requestBody: dealSchema,
      responses: { 201: dealResponseSchema, 422: errorSchema },
    },
    {
      path: '/acme/crm/deals/:id',                 // the id parameter is documented automatically
      methods: ['GET'],
      roles: ['acme_crm:read'],
      handler: getDeal,
      summary: 'Get deal',
      tag,
      responses: { 200: dealResponseSchema, 404: errorSchema },
    },
    {
      path: '/acme/crm/deals/:id',
      methods: ['PATCH'],
      roles: ['acme_crm:write'],
      handler: updateDeal,
      summary: 'Update deal',
      tag,
      requestBody: dealUpdateSchema,
      responses: { 200: dealResponseSchema, 404: errorSchema, 422: errorSchema },
    },
    {
      path: '/acme/crm/deals/:id',
      methods: ['DELETE'],
      roles: ['acme_crm:write'],
      handler: deleteDeal,
      summary: 'Delete deal',
      tag,
      responses: { 200: z.object({ deleted: z.string() }), 404: errorSchema },
    },
  )
}
```

The routes extend the deals feature of [best-practices.md](best-practices.md). Add the public shape next to its other schemas:

```ts
// src/schemas/deal.schema.ts (added)
export const dealResponseSchema = z.object({
  id: z.string(),
  contactId: z.string(),
  title: z.string(),
  stage,
  amountCents: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
})
```

Conventions:

- `path` is relative to `/api/v1` and starts with `/<namespace>/<address>/` (`/acme/crm/deals` for `@acme/crm`; first-party modules use their key: `/contacts/...`, `/emails/...`). Served at `/api/v1/acme/crm/deals`. Paths are global across all modules: the same method + path registered twice silently replaces the other one. A last `:id` also swallows further parts: `DELETE /deals/42/notes` arrives with the id `42/notes`, so load the record first, as below.
- REST shape: plural resources, `:id` params, `GET` list/get, `POST` create, `PATCH` update, `DELETE` delete, `POST /:id/<verb>` for actions (`/cancel`, `/send`, `/sync`). Exact paths win over `:param` paths regardless of order.
- Offer delete only where the admin UI offers it.
- Put the routes in `listeners/api.routes-get.ts`, handlers in `src/api/<resource>.ts`, Zod schemas in `src/schemas/`.

## Route fields

`ExternalApiRoute` (from `@dashnex/types`) extends `AuthRoute`:

| Field | Type | Notes |
|-------|------|-------|
| `path` | `string` | Relative to `/api/v1`; `:name` params |
| `methods` | `string[]` | Upper case |
| `handler` | `(request, params, context) => unknown` | See below |
| `roles` | `string[]` | Key must have one of them (inheritance applies). Omit = any valid key |
| `guards` | `Guard<AuthContext>[]` | Extra checks after roles; return `false` → 403 |
| `summary` | `string` | One line, English; OpenAPI summary and Settings list |
| `description` | `string` | Longer OpenAPI text; mention side effects |
| `tag` | `string` | OpenAPI group; one per module/resource |
| `parameters` | `OpenApiParameter[]` | `{ name, in: 'query' \| 'path' \| 'header', required?, description? }`. Documented as strings; never list path params: they are added automatically and would appear twice |
| `requestBody` | `ZodType` | Documented for POST/PUT/PATCH only. **Not validated for you.** Fields with a default are shown as required: say in `description` which ones are optional |
| `responses` | `Record<number, ZodType>` | Documented per status; 401/403 are added automatically |
| `responseContentType` | `string` | Content type of the 200 response (default `application/json`), e.g. `text/csv` |

Schemas are converted with `z.toJSONSchema` (Zod 4). Use `.describe()` on fields to document them. A schema with `z.date()`, `.transform()` or `z.stringbool()` can't be converted and shows as an empty object: use `z.iso.datetime()` or `z.iso.date()`.

## Handlers, errors and responses

Style Guide § External API endpoints: handlers are thin, like route handlers: parse the request, call the service, return the result.

```ts
// src/api/deals.ts
import type { Deal } from '../models/deal.model.js'
import type { DealInput, DealUpdate } from '../schemas/deal.schema.js'
import { getDeals } from '../services/deal.service.js'

// Only the documented fields: a column added later isn't published by accident
const toPublic = ({ id, contactId, title, stage, amountCents, createdAt, updatedAt }: Deal) =>
  ({ id, contactId, title, stage, amountCents, createdAt, updatedAt })

export async function listDeals(request: Request) {
  const service = await getDeals()
  const { deals, total } = await service.filterDeals(Object.fromEntries(new URL(request.url).searchParams))

  return { deals: deals.map(toPublic), total }
}

export async function getDeal(_request: Request, { id }: { id: string }) {
  return toPublic(await (await getDeals()).getDealById(id))       // throws HttpError 404
}

export async function createDeal(request: Request) {
  const body = (await request.json()) as DealInput                // the service validates it
  const deal = await (await getDeals()).createDeal(body)

  return Response.json(toPublic(deal), { status: 201 })
}

export async function updateDeal(request: Request, { id }: { id: string }) {
  const body = (await request.json()) as DealUpdate
  const service = await getDeals()

  return toPublic(await service.updateDeal(await service.getDealById(id), body))
}

export async function deleteDeal(_request: Request, { id }: { id: string }) {
  const service = await getDeals()
  await service.deleteDeal(await service.getDealById(id))

  return { deleted: id }                                          // never return nothing
}
```

**Don't reuse the handlers of your app's routes.** The two kinds answer differently: here nothing unwraps `{ data }` or `{ data, status: 201 }`, returning nothing is an error, and duplicates aren't turned into 409.

How the result becomes a response:

| Handler does | Response |
|--------------|----------|
| Returns a plain value, `null` included | `200`, JSON body = the value |
| Returns nothing (`undefined`) | **`500`**, although the work was done |
| Returns a `Response` | Sent as is (files, CSV, custom status) |
| Returns `{ success: false, ... }` or `{ error, status: 4xx/5xx }` | That status (default 400), JSON body = the value |
| Throws `HttpError(message, status)` (`@dashnex/core`) | `status`, `{"message": ...}` |
| Throws `ZodError` (from `schema.parse`) | `422`, `{"message":"Validation failed","errors":[{field, message}]}` |
| `request.json()` fails on bad JSON | `400`, `{"message":"Invalid JSON in request body"}` |
| Throws anything else | `500`, `{"message":"Internal Server Error"}`, error logged |

Rules:

- The service parses the body and query with Zod, as for app routes; `requestBody` only documents.
- Return the resource itself (no `{ success, data }` envelope) and throw `HttpError` for 404/409/422 so integrations get real status codes. A duplicate row answers 500 here: in the service, insert with `onConflictDoNothing()` and throw `HttpError(…, 409)` when nothing was inserted ([database.md](database.md)).
- Return the same public shape the `responses` schemas document; never return internal columns, hashes or secrets.
- `context` is the third argument, typed `context?: Context`; read it as `context as ApiAuthContext` (both from `@dashnex/types`).
- `context.user` is the key's owner, with the whole database row (password hash included): never return it. Use it for audit fields, and to scope data when the route is meant for self-service keys (roles inheriting `user:read`/`user:write`).
- No database queries or business logic in the handler (it calls services), no `fetch` to third parties.
- Paginate every list (`page`/`perPage` or `limit`/`offset`, with a max).
- The API has no rate limit. Limit work that costs money or sends something with `consumeRateLimit`, keyed by `context.apiKey.id`, and throw `HttpError(…, 429)` ([abuse-protection.md](abuse-protection.md)).
- Use `context.waitUntil(...)` / `waitUntil` from `@dashnex/core` (since 1.11.0) for follow-up work (webhooks, stats) after the response; see [best-practices.md](best-practices.md).

## Roles in dashnex.json

Declare the roles the routes use in the module's `dashnex.json`. `write` inherits `read`:

```json
{
  "roles": {
    "acme_crm:write": ["acme_crm:read"],
    "acme_crm:read": []
  }
}
```

- Name roles `<namespace>_<address>:read` / `<namespace>_<address>:write`; add narrower ones only when owners need them (`acme_crm:export`).
- These roles appear in the key creation dialog for admins.
- For endpoints regular members may call with their own keys, define a role that inherits a self-service tier, e.g. `"acme_crm:my:read": ["user:read"]`, and scope the handler to `context.user`. Never let a role inherit `admin` or `user`.

## OpenAPI and the Settings › API list

- `GET /api/v1/docs.json` (any valid key) returns an OpenAPI 3.0 document built from all registered routes: `summary`, `description`, `tag`, parameters, request/response schemas and `x-required-roles`.
- The app's Settings › API page lists the endpoints a viewer can call. To translate the summary and group shown there (since `@dashnex/api` 1.3.1), add `i18n` keys from your locale catalogs; `summary`/`tag` stay English for OpenAPI. The field is not in the `ExternalApiRoute` type, so spread it:

```ts
const i18n = (summary: string, tag: string) => ({
  i18n: { namespace: '@acme/crm', summary: `api.${summary}`, tag: `api.tags.${tag}` },
})

context.routes.push({ path: '/acme/crm/deals', methods: ['GET'], handler: listDeals, ...i18n('listDeals', 'deals') })
```

`namespace` is the module's translation namespace (full package name for non-`@dashnex` modules); see [localization.md](localization.md).

## Testing with curl

Create a key with your module's roles in the running app (Settings › API), then:

```bash
KEY=...            # raw key shown once at creation
BASE=$APP_URL/api/v1

curl -s $BASE/docs.json -H "Authorization: Bearer $KEY" | jq '.paths | keys'
curl -s $BASE/acme/crm/deals -H "Authorization: Bearer $KEY"
curl -s -X POST $BASE/acme/crm/deals -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d '{"contactId":"<contact id>","title":"Renewal"}'
```

Also check: no key → 401, a key without the role → 403, bad body → 422, unknown id → 404. In unit tests, call the listener with `{ routes: [] }` and assert paths/roles, and call handlers directly with a `Request` and mocked services.

## Checklist

- [ ] Listener registered for `api.routes_get`; pushes the same routes on every call.
- [ ] Every path starts with `/<namespace>/<address>/`; REST naming; actions as `POST /:id/<verb>`.
- [ ] Every route has `roles` from the module's `dashnex.json` (`<namespace>_<address>:read` / `:write`), never tier roles.
- [ ] `summary`, `tag`, Zod `requestBody` and `responses` on every route.
- [ ] Handlers call services (which Zod-parse input), throw `HttpError` for expected failures, return documented shapes, and always return something.
- [ ] Handlers aren't shared with app routes; costly ones have a rate limit.
- [ ] No secrets or internal fields in responses; lists paginated.
- [ ] README lists the endpoints and required roles.

Related: [mcp.md](mcp.md), [routes.md](routes.md) (internal `/api/...` routes for your own UI), [auth.md](auth.md), [style-guide.md](style-guide.md) § External API endpoints.
