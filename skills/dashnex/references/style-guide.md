# DashNex Developer Style Guide

The coding rules for DashNex apps and marketplace modules. Read before writing server code, client services or migrations; module reviewers cite these rules as "Style Guide § <section>" (e.g. "Style Guide § Error Handling"), so section names are stable.

## Contents

- [REST API Design](#rest-api-design)
- [Response Format](#response-format)
- [Error Handling](#error-handling)
- [Headers](#headers)
- [Architecture / Layer Responsibilities](#architecture--layer-responsibilities) — Route Handlers, Services, MCP Tools, External API endpoints
- [Input Validation](#input-validation)
- [Function Parameters](#function-parameters)
- [Naming](#naming)
- [Query Design](#query-design)
- [Logging](#logging)
- [Return Types](#return-types)
- [Authorization](#authorization)
- [Database / Migrations](#database--migrations)
- [Separation of Responsibilities](#separation-of-responsibilities)
- [Code Organization](#code-organization)
- [Use Framework Features](#use-framework-features)
- [Frontend Data Fetching](#frontend-data-fetching)
- [Dependencies](#dependencies)
- [General](#general)

How the patterns fit together (file layout, singletons, listeners, background work): [best-practices.md](best-practices.md).

## REST API Design

- Use proper HTTP methods: `GET` for reading, `POST` for creating, `PATCH` for partial updates, `PUT` for full updates, `DELETE` for deleting.
- Use standard HTTP methods for CRUD operations — do not add verb postfixes for these (use `DELETE /api/contacts/bulk`, not `POST /api/contacts/bulk/delete`).
- Verb postfixes are acceptable for uncommon operations that don't map to CRUD (`POST /api/contacts/:id/duplicate`, `POST /api/contacts/import`).
- Prefer extending existing endpoints with parameters over creating new ones.
- Name endpoints after the resource, not the action (`/api/contacts/import`, not `/api/contacts/upload-csv`).
- Follow the RESTful URL structure `/api/{module}/{entity}`, nesting relations:
  ```
  GET    /api/{module}/{entity}?type={...}              — list with filter
  GET    /api/{module}/{entity}/:id                     — get by ID
  GET    /api/{module}/{entity}/:id/{relation}          — list related entities
  GET    /api/{module}/{entity}/:id/{relation}/:id      — get specific related entity
  POST   /api/{module}/{entity}                         — create
  PUT    /api/{module}/{entity}/:id                     — update (PATCH for partial)
  DELETE /api/{module}/{entity}/:id                     — delete
  ```
- The versioned prefix `/api/v1/...` belongs to External API endpoints published through `@dashnex/api` ([external-api.md](external-api.md)); the app's own routes use `/api/{module}/...`.
- Register fixed paths before parameterized ones (`/api/contacts/import` before `/api/contacts/:id`).

## Response Format

Return plain values from handlers. The core `core.response` listener turns them into `{ success, data, error }` JSON:

| Handler returns | HTTP status | Body |
|---|---|---|
| `entity`, `[...]`, `{ contacts, total, page }` | 200 | `{ success: true, data: <value> }` |
| `{ data: entity, status: 201 }` | 201 | `{ success: true, data: entity }` |
| nothing (`return;`) | 200 | `{ success: true }` |
| `{ success: true }` | 200 | `{ success: true, data: { success: true } }` |
| a `Response` | as built | passed through untouched |
| a `Promise` of any of the above | — | awaited first |
| `throw new HttpError('Not Found', 404)` | 404 | `{ success: false, error: 'Not Found' }` |

```ts
// correct
return entity
return { key, plaintextKey }
return { data: entity, status: 201 }
return;

// correct — known error: throw
throw new HttpError('Not Found', 404)

// incorrect — do not return error objects (use HttpError)
return { error: 'Not Found', status: 404 }

// avoid — an empty 204: client services expect a JSON body (and before @dashnex/core 1.22.3 the request fails)
return { status: 204 }

// incorrect unless really needed (streaming, files, redirects)
return new Response(JSON.stringify({ success: true }), { status: 200, headers: ... })
```

- The listener inspects the returned object's top-level keys: a `status` from 200 to 599 becomes the HTTP status, `data` is unwrapped and anything next to it is dropped, `error` is copied but doesn't change the status (`{ error }` alone answers 200), `success: false` without `status` gives 400. If an entity you return has any of these keys itself (e.g. a numeric `status` column), wrap it: `return { data: entity }`.
- Return an object rather than a bare string, number or boolean (`{ count: 5 }`), so fields can be added later. All cases: [routes.md](routes.md#responses).
- Do not add your own `data` wrapper otherwise — the framework already wraps.
- Return meaningful values when applicable (e.g. the count of removed items: `return { removed: 12 }`).

## Error Handling

- Do not use `try/catch` in route handlers — the router catches the error, emits `core.error`, and the core listener answers.
- **`HttpError`** (`import { HttpError } from '@dashnex/core'`, `new HttpError(message, status = 500)`) → `{ success: false, error: message }` with that status.
- **ZodError** → status **422**, `{ success: false, error: "<first issue message>", errors: [{ field: "a.b", message }] }`. Write user-facing messages in your schemas.
- **Database constraint failures** are mapped, inside `db.batch()` too since `@dashnex/core` 1.22.4 ([database.md](database.md#queries)): `UNIQUE constraint failed` → 409 "A record with this value already exists", `NOT NULL constraint failed` → 400, `FOREIGN KEY constraint failed` → 400. Any other database error (lost connection, timeout) → 500 (since `@dashnex/core` 1.10.2; earlier versions answered 400).
- **Anything else** → 500 with the plain-text body `Internal Server Error` (not JSON). Client code must check `response.ok` before parsing.
- The router already logs every error thrown from a handler — do not catch, log and rethrow.
- For known conditions (not found, invalid state, forbidden) throw `HttpError` — never return `{ error, status }` objects:
  ```ts
  import { HttpError } from '@dashnex/core';

  // correct — known condition
  if (!broadcast) {
    throw new HttpError('Broadcast not found', 404);
  }

  // correct — let validation errors bubble up to core.error
  const validated = schema.parse(input);

  // incorrect — returning an error object
  if (!broadcast) {
    return { error: 'Broadcast not found', status: 404 };
  }

  // incorrect — catching errors manually in a handler
  try {
    await service.update(entity, body);
  } catch (error) {
    return { error: error.message, status: 400 };
  }
  ```
- Don't throw in event listeners or route guards to stop a request: the event dispatcher catches and logs listener errors, and a guard that throws answers a plain 500 (before `@dashnex/auth` 1.16.2 the handler ran). To reject from a `core.*` listener or a guard, set `context.response = Response.json({ success: false, error }, { status })` and return `false` from a guard.
- Work that must not fail the request (notifying other modules after a save) goes in `waitUntil` or its own `.catch()` — see [best-practices.md](best-practices.md#background-work-waituntil).

## Headers

- Do not set `Content-Type`, `Authorization` or other headers the framework already sets. `authFetch` (from `useAuth()` or `getGlobalAuthFetch()`, `@dashnex/auth/client`) adds `Content-Type: application/json` and the bearer token; the response listener sets the JSON content type.

## Architecture / Layer Responsibilities

Each layer has a strict responsibility. Do not mix concerns across layers.

### Route Handlers (routes/)

Handlers are thin — they deal only with the HTTP layer:

- Extract the request body, query params and route params.
- Identify the current user from the request context.
- Call the appropriate service method with entity objects.
- Return the result (plain value, wrapped by the response listener).

Handlers must **not** contain business logic, Zod validation or database operations. Signature: `(request: Request, params: { ... }, context: AuthContext)` — `params` holds the path placeholders, `context.user` is set when the route has `roles`.

```ts
import { getUser } from '@dashnex/auth';
import { getKeys } from '../services/key.service.js';

// correct — typed params; the route has roles: ['user'], so a user is always present
export async function deleteKey(request: Request, { id }: { id: string }) {
  const user = await getUser(request);
  const service = await getKeys();
  const key = await service.getUserKey(user!, id); // throws HttpError(404) when missing or not owned

  await service.deleteKey(key);
}

// incorrect — `any` params, DB access in the handler
export async function deleteKey(request: Request, params: any) {
  const db = await getDatabase();
  await db.delete(keys).where(eq(keys.id, params.id));
}
```

### Services (services/)

Services own all business logic and data access:

- Validate input with **Zod schemas** at the service boundary.
- Contain all database queries and operations.
- Enforce business rules (ownership checks, limits).
- Return entity objects or simple types — never `Response` objects.

Services are singletons — do not pass them as function parameters. Import the accessor and call it (`const service = await getContacts()`).

```ts
// correct — validation, DB and business rules live in the service
async createKey(user: User, params: CreateKeyInput): Promise<{ key: ApiKey; plaintextKey: string }> {
  const validated = createKeySchema.parse(params);
  const plaintextKey = generateSecret();
  const db = await getDatabase();
  const [key] = await db.insert(keys)
    .values({ ...validated, userId: user.id, hash: await hashSecret(plaintextKey) })
    .returning();

  return { key, plaintextKey };
}
```

**Service method return values:**

1. A full entity or an array of entities.
2. `true` / `false` for yes/no operations.
3. In rare cases `{ items, total }` for paginated lists.

**On error**, throw `HttpError(message, status?)` from `@dashnex/core` (or a plain `Error` when no specific status applies). `core.error` turns it into the response; Zod and database errors are mapped automatically.

```ts
// correct — throw on error, return the entity on success
async getKeyById(id: string): Promise<ApiKey> {
  const db = await getDatabase();
  const key = await db.select().from(keys).where(eq(keys.id, id)).get();
  if (!key) throw new HttpError('Key not found', 404);

  return key;
}

// incorrect — returning a partial entity
return { id: key.id, name: key.name };

// incorrect — returning a Response from a service
return new Response(JSON.stringify(key), { status: 200 });

// incorrect — returning an ad-hoc error envelope
return { success: false, error: 'Key not found', status: 404 };
```

### MCP Tools (mcp-tools/)

MCP tools follow the same pattern as route handlers — thin wrappers:

- Parse tool arguments (Zod).
- Call service methods.
- Return the result (`{ content: [{ type: 'text', text: JSON.stringify(result) }] }`).

MCP tools must **not** contain database operations or business logic. Details: [mcp.md](mcp.md).

### External API endpoints

External API endpoints (published on `/api/v1` through `@dashnex/api`) follow the same pattern:

- Parse the request.
- Call service methods.
- Return the result.

External API endpoints must **not** contain database operations or business logic. Details: [external-api.md](external-api.md).

## Input Validation

- **Always** validate data that comes from users (bodies, query strings, MCP arguments, webhook payloads, CLI input) with Zod schemas — no exceptions.
- Remove manual validation code when a Zod schema already covers it.
- Put user-facing messages in the schema (`z.string().max(255, 'Name is too long')`): the first issue's message becomes the API error.

## Function Parameters

- Pass entity objects to service methods, not their IDs — the service extracts what it needs:
  ```ts
  // correct
  getContactFieldValues(contact)
  checkProductAccess(contact, product)

  // incorrect — IDs instead of entities, entities hidden in an untyped options object
  getContactFieldValues(contact.id)
  checkProductAccess({ contact, productId }: { contact: any; productId: string })
  ```
- Keep a small number of required arguments as separate parameters:
  ```ts
  async getBestsellers(dateStart: Date, dateEnd: Date, limit = 50, offset = 0)
  ```
- Use proper types — prefer `Date` over `string` for dates.
- An options object is acceptable when a function has many optional fields:
  ```ts
  async searchContacts(query: string, options?: { limit?: number; offset?: number; sortBy?: string; order?: 'asc' | 'desc' })
  ```
- When passing several related entities to a utility/registration call, group them in a named object:
  ```ts
  registerUserTools(context, { contact })
  ```
- Avoid `any`, `unknown` and loose types like `Record<string, unknown>`. Define explicit types or interfaces for the expected shape.

## Naming

- Do not put type names in variable names (`emails`, not `emailArray`).
- Service method names are self-descriptive and reusable:
  ```ts
  // correct
  contactService.findTagsByIds(ids)
  service.listKeys(user)
  service.deleteKey(key)
  service.regenerate(key)

  // incorrect
  contactService.getDataByMultipleTagIdentifiers(ids)
  service.deleteKeyByUserId(userId, keyId)
  ```
- Method names match their return type: a method returning `boolean` reads like a yes/no question (`hasAccess()`, `isActive()`).
- Prefer OOP-style calls — pass entity objects, not primitive IDs:
  ```ts
  // correct
  const key = await service.getKeyById(params.id)
  await service.deleteKey(key)

  // incorrect
  await service.deleteKey(userId, keyId)
  ```
- Event listeners use the `on` prefix (`onMenuGet`, `onContactCreated`); your own event names are `<namespace>_<address>.<snake_case>` (`acme_crm.deal_won`; first-party modules use their key: `contacts.contact_created`).

## Query Design

- Make the query return related data (JOINs) instead of writing post-processing code.
- Use aggregation in SQL (`COUNT`, `SUM`, `GROUP BY`) instead of computing over fetched rows in JavaScript.

## Logging

- Wrap debug and info logs in a debug-mode check, or use the `debug()` helper from `@dashnex/core` (same `DEBUG` gate, and its lines also reach `dashnex app tail`):
  ```ts
  process.env.DEBUG && console.log('[crm] syncing', deal.id)
  debug('[crm] syncing', deal.id)
  ```
- Log errors with `console.error` without the check, so they always show:
  ```ts
  console.error('[crm] payment webhook failed', error)
  ```
- Do not log errors the router already logs (anything thrown from a handler).
- Never log secrets, tokens, passwords or full request bodies with personal data.

## Return Types

- Return full entity objects or simple types (`number`, `string`, `boolean`, arrays). Do not cherry-pick columns — return whole entities and join related entities as nested objects:
  ```ts
  // correct — full entities, offer joined as a nested object
  return db.select().from(purchases)
    .innerJoin(offers, eq(offers.id, purchases.offerId))

  // incorrect — hand-picked columns create fragile, untyped results
  return db.select({
    purchaseId: purchases.id,
    offerName: offers.name,
    status: purchases.status,
  }).from(purchases).innerJoin(...)
  ```
- Structure aggregated/analytics results around entity objects where available:
  ```ts
  // correct
  return { offer: { id, name }, activeCount: 5, cancelledCount: 2 }

  // incorrect — flat unstructured fields
  return { offerId: '...', offerName: '...', activeCount: 5 }
  ```
- Always declare return types — do not return ad-hoc untyped objects.

## Authorization

- Restrict routes with the `roles` array on the route (`roles: ['admin']`). `@dashnex/auth` checks it in `core.params` before the handler runs (401 when not signed in, 403 when the role is missing). Empty or missing `roles` = public route.
- Do not re-check what the route's `roles` already guarantees (signed-in user, admin role) inside the handler or service.
- Know the role hierarchy: `owner` inherits `admin`, `admin` inherits `user`, `user` inherits `guest`. Use `roles: ['admin']`, not `['owner', 'admin']`. Module roles (`acme_crm:read`) are not part of it: use them on External API routes, not on the app's own routes and pages ([auth.md](auth.md#module-roles)).
- For in-code checks (MCP tools, listeners, ownership rules) use `hasRole(user, 'admin')` from `@dashnex/auth`, which follows inheritance — never `user.roles.includes('admin')`, which shuts owners out.
- Put other access rules in guards (`guards: [...]` on the route, type `Guard<AuthContext>` from `@dashnex/types`), one per file (e.g. `guards/mcp.guard.ts`). A guard returns the context to allow, or sets `context.response` and returns `false` to deny. See [auth.md](auth.md).
- Scope every query to what the caller may see (their own records for `user` routes).

## Database / Migrations

- Do not use `CHECK` constraints for value lists (enums) in migrations — adding a value then needs a table rebuild. Use `text` and validate with Zod.
- Optimize queries — look records up by indexed columns or key prefixes instead of scanning all rows; add indexes for columns you filter or join on.
- Use `COUNT(*)` to count rows — do not fetch all rows to read `.length`.
- **Avoid N+1 queries** — do not load items and then query per item in a loop. Use one query with JOINs and `GROUP BY`.
- **Combine similar queries into one** — instead of five `COUNT` queries use one with `SUM(CASE WHEN ... THEN 1 ELSE 0 END)`.
- **Never use `sql.raw()` with string interpolation** — it bypasses parameterization (SQL injection). Use the `sql` tagged template:
  ```ts
  // correct — parameterized
  sql`SELECT * FROM users WHERE created_at >= ${dateStart}`

  // incorrect — SQL injection risk
  sql.raw(`SELECT * FROM users WHERE created_at >= '${dateStart}'`)
  ```
- **Do not use transactions** — the database (Cloudflare D1) does not support them. Design writes to be safe without rollback; when several statements must succeed or fail together, send them as one `db.batch([...])`.
- Keep each statement under D1's limit of 100 bound parameters: chunk large `inArray(...)` lists and multi-row inserts.
- **Merge multiple migrations into one** — if a PR or feature branch adds several migrations, combine them into a single file.
- Migrations are not transactional across runs: write them to be safe to re-run (`CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`).
- **TypeScript migrations** — needed for backfills or anything with logic, and recommended for schema changes too: only a TypeScript migration with `down()` can be undone by `dashnex db rollback`. Plain `.sql` is accepted. Write `migrations/NNN_name.ts` exporting `up(ctx)` and `down(ctx)` (`import type { MigrationContext } from '@dashnex/types'`). Use `ctx.execute(sql, params)` / `ctx.query(sql, params)` with `?` placeholders; never interpolate values into SQL.
- **Keep migration files self-contained** — import npm packages only, never `../src/...` (published packages ship only `dist/` and `migrations/`). The same file must work locally and with `--remote`; a migration has no Drizzle instance or D1 binding.
- **Always write `down()`** for TypeScript migrations when the change is reversible — `dashnex db rollback` only reverts migrations that have it.
- Never edit a migration that has been released; add a new one.

More: [database.md](database.md).

## Separation of Responsibilities

Where code belongs. Before writing new code, decide whether it belongs in the current module:

- **Module-specific logic** stays in the module — business rules, routes, services and UI unique to its domain.
- **Reusable utilities and shared patterns** (for platform developers; a marketplace module keeps its own copy, because it can't change `@dashnex/*`) belong in a shared package (`@dashnex/core`, `@dashnex/mcp`, `@dashnex/ui`) — if another module could need the same logic, it should not live in yours.
- **Cross-module data access** — use the other module's exported service (`getContacts()`) or API. Do not read, join or write another module's tables, even through a model it exports, and do not duplicate its logic: its schema is not a contract ([database.md](database.md#how-the-database-is-shared)).
- **Check before adding** — look for the functionality in shared packages and other modules first. Duplication across modules signals that code belongs in a shared layer.
- **Do not bloat shared packages** with module-specific logic — extract only code that several modules need.

## Code Organization

- Do not keep dead code or unused files (e.g. unused database config files, leftover template routes and pages).
- Export models, services and types other modules may need from the server entry (`src/server.ts`).
- Move standalone functions out of classes when they don't belong to the class.
- Platform modules: when a utility repeats across modules, extract it to a shared package (`@dashnex/mcp`, `@dashnex/core`) instead of duplicating it.
- Add empty lines between logical blocks and before `return`.

## Use Framework Features

- Use what the framework provides instead of reimplementing it: the handler's `params` argument (not URL parsing for path params), `context.user` / `getUser()`, `HttpError`, the response listener, `roles` and guards, `waitUntil`, `consumeRateLimit` and form tokens, `getOption`/`setOption` for settings, `@dashnex/ui` components.
- Format dates and times for display with `formatDate` / `formatTime` / `formatDateTime` from `@dashnex/core/client` (or `@dashnex/core` on the server), not `toLocale*String`, `Intl.DateTimeFormat` or `useFormatter().dateTime`: they use the IANA time zone rules bundled in core, so times stay correct in browsers with outdated rules. Since `@dashnex/core` 1.22.0 — see [localization.md](localization.md#dates-and-time-zones).

## Frontend Data Fetching

- Do not use `fetch().then().catch()` chains in `useEffect` or anywhere in component code. Put API calls in client service functions under `services/client/` and call them with `async`/`await`:
  ```ts
  // incorrect — raw fetch chain in a component
  useEffect(() => {
    fetch('/api/contacts')
      .then(res => res.json())
      .then(setContacts)
      .catch(console.error);
  }, []);

  // correct — client service (services/client/contacts.ts)
  import { getGlobalAuthFetch } from '@dashnex/auth/client';
  import type { ResponseBody } from '@dashnex/types';

  export async function listContacts(): Promise<Contact[]> {
    const authFetch = getGlobalAuthFetch();
    if (!authFetch) throw new Error('Not signed in');

    const res = await authFetch('/api/contacts');
    const body = (await res.json()) as ResponseBody<Contact[]>;
    if (!body.success) throw new Error(body.error ?? 'Could not load contacts');

    return body.data ?? [];
  }

  // correct — call the service with async/await
  useEffect(() => {
    const load = async () => {
      setContacts(await listContacts());
    };
    load();
  }, []);
  ```
- Use `authFetch` for the app's own authenticated API; do not read tokens from storage yourself.
- Prefer `@dashnex/ui` components and use Tailwind classes; see [ui.md](ui.md).

## Dependencies

- Before adding an npm dependency, check whether the webapp already provides it (see the webapp's `package.json`) and reuse it — particularly `drizzle-orm`, `zod`, `lexical`, `react`, `react-dom`, `vinext`, `@paralleldrive/cuid2`.
- Declare packages the webapp provides, and the `@dashnex/*` modules you import, as `peerDependencies`, not `dependencies`, so the app's single copy is used. Keep them in `devDependencies` too for local builds.
- Set the lowest `@dashnex/*` peer versions that contain the features you use (e.g. `"@dashnex/core": "^1.11.0"` for `waitUntil`). See [module-config.md](module-config.md).
- Do not add a dependency for something the platform or a few lines of code already do.

## General

- Do not add artificial limits unless there is a technical reason for them.
- Do not over-engineer: if the framework or architecture already handles something, do not reimplement it.
