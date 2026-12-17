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
4. `ApiKeyRolesGuard`: when the route has `roles`, the **key's** roles must satisfy one of them (with inheritance). Fail → `403 {"message":"Insufficient permissions"}`.
5. The route's own `guards`, in order. Any `false` → `403 {"message":"Forbidden"}`.
6. Call `handler(request, params, context)` and serialize the result (see Handlers).

Every route, including `GET /api/v1/docs.json`, needs a valid key. A route with no `roles` is callable by any valid key.

Because routes are collected once per isolate, the `api.routes_get` listener must push the same routes every time: never branch on the request, the user or settings.

## API keys and roles

Keys are created in the app (admins: Settings › API; other users: the account's API Keys tab, shown only when some endpoint is callable with self-service roles), or through `POST /api/v1/keys`. Stored as SHA-256 hashes; the raw key is shown once.

- Each key carries its own list of roles, chosen at creation. Route `roles` are checked against the **key's** roles, not the owner's.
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
import { bookingSchema, createBookingSchema, updateBookingSchema } from '../schemas/booking.schema.js'
import { listBookings, getBooking, createBooking, updateBooking, cancelBooking } from '../api/bookings.js'

const errorSchema = z.object({ message: z.string() })
const tag = 'Acme Bookings'

export async function onApiRoutesGet(context: ApiRoutesGetContext): Promise<void> {
  context.routes.push({
    path: '/acme/bookings',
    methods: ['GET'],
    roles: ['acme:read'],
    handler: listBookings,
    summary: 'List bookings',
    description: 'Returns bookings, newest first. Paginate with page and perPage.',
    tag,
    parameters: [
      { name: 'page', in: 'query', description: 'Page number, from 1' },
      { name: 'perPage', in: 'query', description: 'Items per page, max 100' },
      { name: 'status', in: 'query', description: 'confirmed | cancelled' },
    ],
    responses: { 200: z.object({ items: z.array(bookingSchema), total: z.number() }) },
  })

  context.routes.push({
    path: '/acme/bookings/:id',
    methods: ['GET'],
    roles: ['acme:read'],
    handler: getBooking,
    summary: 'Get booking',
    tag,
    parameters: [{ name: 'id', in: 'path', required: true, description: 'Booking id' }],
    responses: { 200: bookingSchema, 404: errorSchema },
  })

  context.routes.push({
    path: '/acme/bookings',
    methods: ['POST'],
    roles: ['acme:write'],
    handler: createBooking,
    summary: 'Create booking',
    tag,
    requestBody: createBookingSchema,
    responses: { 200: bookingSchema, 422: errorSchema },
  })

  context.routes.push({
    path: '/acme/bookings/:id',
    methods: ['PATCH'],
    roles: ['acme:write'],
    handler: updateBooking,
    summary: 'Update booking',
    tag,
    requestBody: updateBookingSchema,
    responses: { 200: bookingSchema, 404: errorSchema },
  })

  context.routes.push({
    path: '/acme/bookings/:id/cancel',
    methods: ['POST'],
    roles: ['acme:write'],
    handler: cancelBooking,
    summary: 'Cancel booking',
    description: 'Cancels the booking and emails the customer.',
    tag,
    responses: { 200: bookingSchema, 404: errorSchema },
  })
}
```

Conventions:

- `path` is relative to `/api/v1` and starts with `/<namespace>/` (package scope without `@`; first-party modules use their key: `/contacts/...`, `/emails/...`). Served at `/api/v1/acme/bookings`. Paths are global across all modules: the same method + path registered twice silently replaces the other one.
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
| `parameters` | `OpenApiParameter[]` | `{ name, in: 'query' \| 'path' \| 'header', required?, description? }`. Documented as strings; path params are added automatically |
| `requestBody` | `ZodType` | Documented for POST/PUT/PATCH only. **Not validated for you** |
| `responses` | `Record<number, ZodType>` | Documented per status; 401/403 are added automatically |
| `responseContentType` | `string` | Content type of the 200 response (default `application/json`), e.g. `text/csv` |

Schemas are converted with `z.toJSONSchema` (Zod 4). Use `.describe()` on fields to document them.

## Handlers, errors and responses

Style Guide § External API endpoints: handlers are thin, like route handlers: parse the request, call the service, return the result.

```ts
// src/api/bookings.ts
import { HttpError } from '@dashnex/core'
import type { ApiAuthContext } from '@dashnex/types'
import { getBookings } from '../services/booking.service.js'
import { createBookingSchema, listBookingsQuerySchema } from '../schemas/booking.schema.js'

export async function listBookings(request: Request) {
  const query = listBookingsQuerySchema.parse(Object.fromEntries(new URL(request.url).searchParams))
  const service = await getBookings()

  return service.list(query)
}

export async function getBooking(_request: Request, { id }: { id: string }) {
  const service = await getBookings()
  const booking = await service.getById(id)

  if (!booking) {
    throw new HttpError('Booking not found', 404)
  }

  return service.toPublic(booking)
}

export async function createBooking(request: Request, _params: unknown, context?: ApiAuthContext) {
  const input = createBookingSchema.parse(await request.json())
  const service = await getBookings()

  return service.create(input, { createdBy: context?.user?.id })
}
```

How the result becomes a response:

| Handler does | Response |
|--------------|----------|
| Returns a plain value | `200`, JSON body = the value |
| Returns a `Response` | Sent as is (files, CSV, custom status) |
| Returns `{ success: false, ... }` or `{ error, status: 4xx/5xx }` | That status (default 400), JSON body = the value |
| Throws `HttpError(message, status)` (`@dashnex/core`) | `status`, `{"message": ...}` |
| Throws `ZodError` (from `schema.parse`) | `422`, `{"message":"Validation failed","errors":[{field, message}]}` |
| `request.json()` fails on bad JSON | `400`, `{"message":"Invalid JSON in request body"}` |
| Throws anything else | `500`, `{"message":"Internal Server Error"}`, error logged |

Rules:

- Always `schema.parse()` the body and query with Zod; `requestBody` only documents.
- Return the resource itself (no `{ success, data }` envelope) and throw `HttpError` for 404/409/422 so integrations get real status codes.
- Return the same public shape the `responses` schemas document; never return internal columns, hashes or secrets.
- `context.user` is the key's owner. Use it for audit fields, and to scope data when the route is meant for self-service keys (roles inheriting `user:read`/`user:write`).
- No database queries or business logic in the handler (it calls services), no `fetch` to third parties.
- Paginate every list (`page`/`perPage` or `limit`/`offset`, with a max).
- Use `context.waitUntil(...)` / `waitUntil` from `@dashnex/core` (since 1.11.0) for follow-up work (webhooks, stats) after the response; see [best-practices.md](best-practices.md).

## Roles in dashnex.json

Declare the roles the routes use in the module's `dashnex.json`. `write` inherits `read`:

```json
{
  "roles": {
    "acme:write": ["acme:read"],
    "acme:read": []
  }
}
```

- Name roles `<namespace>:read` / `<namespace>:write`; add narrower ones only when owners need them (`acme:bookings:cancel`).
- These roles appear in the key creation dialog for admins.
- For endpoints regular members may call with their own keys, define a role that inherits a self-service tier, e.g. `"acme:my:read": ["user:read"]`, and scope the handler to `context.user`.

## OpenAPI and the Settings › API list

- `GET /api/v1/docs.json` (any valid key) returns an OpenAPI 3.0 document built from all registered routes: `summary`, `description`, `tag`, parameters, request/response schemas and `x-required-roles`.
- The app's Settings › API page lists the endpoints a viewer can call. To translate the summary and group shown there (since `@dashnex/api` 1.3.1), add `i18n` keys from your locale catalogs; `summary`/`tag` stay English for OpenAPI. The field is not in the `ExternalApiRoute` type, so spread it:

```ts
const i18n = (summary: string, tag: string) => ({
  i18n: { namespace: '@acme/bookings', summary: `api.${summary}`, tag: `api.tags.${tag}` },
})

context.routes.push({ path: '/acme/bookings', methods: ['GET'], /* ... */, ...i18n('listBookings', 'bookings') })
```

`namespace` is the module's translation namespace (full package name for non-`@dashnex` modules); see [localization.md](localization.md).

## Testing with curl

Create a key with your module's roles in the running app (Settings › API), then:

```bash
KEY=...            # raw key shown once at creation
BASE=$APP_URL/api/v1

curl -s $BASE/docs.json -H "Authorization: Bearer $KEY" | jq '.paths | keys'
curl -s $BASE/acme/bookings -H "Authorization: Bearer $KEY"
curl -s -X POST $BASE/acme/bookings -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d '{"serviceId":"svc_1","startsAt":"2026-12-20T10:00:00Z"}'
```

Also check: no key → 401, a key without the role → 403, bad body → 422, unknown id → 404. In unit tests, call the listener with `{ routes: [] }` and assert paths/roles, and call handlers directly with a `Request` and mocked services.

## Checklist

- [ ] Listener registered for `api.routes_get`; pushes the same routes on every call.
- [ ] Every path starts with `/<namespace>/`; REST naming; actions as `POST /:id/<verb>`.
- [ ] Every route has `roles` from the module's `dashnex.json` (`<namespace>:read` / `:write`), never tier roles.
- [ ] `summary`, `tag`, Zod `requestBody` and `responses` on every route.
- [ ] Handlers Zod-parse input, call services, throw `HttpError` for expected failures, return documented shapes.
- [ ] No secrets or internal fields in responses; lists paginated.
- [ ] README lists the endpoints and required roles.

Related: [mcp.md](mcp.md), [routes.md](routes.md) (internal `/api/...` routes for your own UI), [auth.md](auth.md), [style-guide.md](style-guide.md) § External API endpoints.
