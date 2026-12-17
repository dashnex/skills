# DashNex Best Practices

The working patterns behind the [Style Guide](style-guide.md): module file layout, handler/service/model/schema code, listeners and events, sharing code across modules, background work and the request lifecycle. Read before adding a feature to a module or app.

## Contents

- [Module file structure](#module-file-structure)
- [Server entry (server.ts)](#server-entry-serverts)
- [Route definitions](#route-definitions)
- [Route handlers](#route-handlers)
- [Services (singleton pattern)](#services-singleton-pattern)
- [Models (Drizzle ORM)](#models-drizzle-orm)
- [Schemas (Zod)](#schemas-zod)
- [Event listeners](#event-listeners)
- [Emitting events](#emitting-events)
- [Sharing functionality with other modules](#sharing-functionality-with-other-modules)
- [MCP tools](#mcp-tools)
- [Background work (waitUntil)](#background-work-waituntil)
- [Request lifecycle](#request-lifecycle)
- [ESM imports](#esm-imports)
- [Dependencies](#dependencies)

## Module file structure

```
src/
  server.ts              # default export: server ModuleConfig; re-exports for other modules
  client.ts              # default export: client ModuleConfig (pages, client listeners, locales)
  worker.ts              # optional: `scheduled` / `queue` handlers (package export "./worker")
  routes/
    index.ts             # AuthRoute[]
    <entity>.ts          # thin handlers per entity
  services/
    <entity>.service.ts  # singleton + class: business logic and DB access
    client/<entity>.ts   # browser-side API calls (authFetch)
  models/<entity>.model.ts
  schemas/<entity>.schema.ts
  listeners/<event-name>.ts   # file named after the event: system.menu-get.ts, mcp.tools-get.ts
  guards/<name>.guard.ts
  mcp-tools/<tool-name>.ts    # optional
  pages/index.tsx + <Page>.tsx
  components/
  commands/index.ts      # optional CliCommandConfig[]
  locales/en.json …      # translations
migrations/NNN_name.sql | NNN_name.ts
dashnex.json             # bindings, env (can be {})
package.json             # "dashnex": { "minAppVersion" }, peerDependencies
```

Package fields, exports and `dashnex.json`: [module-config.md](module-config.md).

## Server entry (server.ts)

```ts
import type { ModuleConfig } from '@dashnex/types';
import packageJson from '../package.json' with { type: 'json' };
import dashnexConfig from '../dashnex.json' with { type: 'json' };
import { routes } from './routes/index.js';
import { onContactCreated } from './listeners/contacts.contact-created.js';
import { onMcpToolsGet } from './listeners/mcp.tools-get.js';

// Public surface for other modules
export { getDeals, type DealCreatedContext } from './services/deal.service.js';
export { deals, type Deal, type NewDeal } from './models/deal.model.js';
export { dealSchema, type DealInput } from './schemas/deal.schema.js';

export default {
  name: packageJson.name,
  version: packageJson.version,
  description: packageJson.description,
  ...dashnexConfig,
  locales: {
    en: () => import('./locales/en.json'),
    es: () => import('./locales/es.json'),
  },
  routes,
  listeners: [
    { event: 'contacts.contact_created', handler: onContactCreated, priority: 100 },
    { event: 'mcp.tools_get', handler: onMcpToolsGet },
  ],
} as ModuleConfig;
```

- Spread `dashnex.json` into the config; take `name`/`version`/`description` from `package.json`.
- Declare `locales` on both `server.ts` and `client.ts` ([localization.md](localization.md)).
- Re-export services, models, schemas and event context types that other modules may use.

## Route definitions

```ts
import type { AuthRoute } from '@dashnex/types';
import { listDeals, getDeal, createDeal, importDeals } from './deal.js';

export const routes: AuthRoute[] = [
  { path: '/api/acme/crm/deals/import', methods: ['POST'], roles: ['admin'], handler: importDeals },
  { path: '/api/acme/crm/deals', methods: ['GET'], roles: ['admin'], handler: listDeals },
  { path: '/api/acme/crm/deals', methods: ['POST'], roles: ['admin'], handler: createDeal },
  { path: '/api/acme/crm/deals/:id', methods: ['GET'], roles: ['admin'], handler: getDeal },
];
```

- `roles: ['admin']` — admins and owners. `roles: ['user']` — any signed-in user. `roles: []` or omitted — public.
- Path params use `:name`. Put fixed paths before parameterized ones.
- Extra checks go in `guards: [...]`. More options (CORS, catch-all paths, `core.route_resolve`): [routes.md](routes.md).

## Route handlers

```ts
import { getDeals } from '../services/deal.service.js';

// GET with query params — pass raw values, the service's schema coerces and validates them
export async function listDeals(request: Request) {
  const query = Object.fromEntries(new URL(request.url).searchParams);
  const service = await getDeals();

  return service.filterDeals(query);
}

// GET with a path param — the service throws HttpError(404)
export async function getDeal(_request: Request, { id }: { id: string }) {
  const service = await getDeals();

  return service.getDealById(id);
}

// POST with a body
export async function createDeal(request: Request) {
  const body = await request.json();
  const service = await getDeals();

  return { data: await service.createDeal(body), status: 201 };
}
```

- Signature: `(request: Request, params: { ... }, context: AuthContext)`. `params` holds path placeholders; `context` is the shared request context (`context.user` on routes with `roles`, `context.waitUntil`).
- Query params: `new URL(request.url).searchParams`. Body: `await request.json()` (or `request.formData()` for uploads).
- Return plain values; throw `HttpError` for known failures. No Zod, no DB, no `try/catch` ([Style Guide § Error Handling](style-guide.md#error-handling)).
- Error messages users see are translated text: `const t = await getTranslations('<ns>')` from `@dashnex/core` works in routes, services, listeners, cron and queues since 1.15.0 ([localization.md](localization.md#server-code-outside-a-page)).

## Services (singleton pattern)

One service class per entity, one accessor per service, instance stored on `globalThis` so every module and bundle shares it:

```ts
import { getDatabase, getEvents, HttpError } from '@dashnex/core';
import { eq } from 'drizzle-orm';
import { deals, type Deal } from '../models/deal.model.js';
import { dealSchema, dealFilterSchema, type DealInput } from '../schemas/deal.schema.js';

declare global {
  var ACME_CRM_DEALS: DealService | undefined;
}

export const getDeals = async (): Promise<DealService> => {
  globalThis.ACME_CRM_DEALS ??= new DealService();

  return globalThis.ACME_CRM_DEALS;
};

export class DealService {
  async createDeal(input: DealInput): Promise<Deal> {
    const validated = dealSchema.parse(input);
    const db = await getDatabase();
    const [deal] = await db.insert(deals).values(validated).returning();

    await getEvents().emit('crm.deal_created', { deal });

    return deal;
  }

  async getDealById(id: string): Promise<Deal> {
    const db = await getDatabase();
    const [deal] = await db.select().from(deals).where(eq(deals.id, id));
    if (!deal) throw new HttpError('Deal not found', 404);

    return deal;
  }
}
```

- Prefix the global with your namespace and module (`ACME_CRM_DEALS`) so it cannot collide with another module's.
- Call `getDatabase()` inside each method, not in the constructor: it is cheap and resolves the current binding, so the long-lived singleton never holds a stale one.
- Validate with Zod at the service boundary; emit events after mutations; return typed entities.
- Bulk operations: keep each statement under D1's 100 bound parameters — chunk ids (`inArray`) and multi-row inserts.

## Models (Drizzle ORM)

```ts
import { date } from '@dashnex/core';
import { sqliteTable, text, integer, real, index } from 'drizzle-orm/sqlite-core';
import { createId } from '@paralleldrive/cuid2';

export const deals = sqliteTable('crm_deals', {
  id: text('id').primaryKey().$defaultFn(() => createId()),
  contactId: text('contact_id').notNull(),
  title: text('title').notNull(),
  stage: text('stage').notNull().default('new'),
  amount: real('amount'),
  won: integer('won', { mode: 'boolean' }).notNull().default(false),
  createdAt: date('created_at').$defaultFn(() => new Date()),
  updatedAt: date('updated_at').$defaultFn(() => new Date()),
}, (table) => [
  index('idx_crm_deals_contact').on(table.contactId),
]);

export type Deal = typeof deals.$inferSelect;
export type NewDeal = typeof deals.$inferInsert;
```

- CUID2 primary keys (`createId()`).
- `date()` from `@dashnex/core` for dates: stored as ISO text, read back as `Date`.
- `snake_case` column names; prefix table names with your module to avoid clashes.
- `integer(name, { mode: 'boolean' })` for booleans; `text` (not `CHECK` constraints) for enums.
- Index the columns you filter and join on. Export `$inferSelect` and `$inferInsert` types.
- The model must match the migration that creates the table ([database.md](database.md)).

## Schemas (Zod)

```ts
import { z } from 'zod';

export const dealSchema = z.object({
  contactId: z.string().min(1, 'Contact is required'),
  title: z.string().trim().min(1, 'Title is required').max(255, 'Title is too long'),
  stage: z.enum(['new', 'won', 'lost']).default('new'),
  amount: z.number().nonnegative().optional(),
});
export type DealInput = z.infer<typeof dealSchema>;

export const dealFilterSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(50),
  stage: z.enum(['new', 'won', 'lost']).optional(),
});
```

- One schema file per entity; export the inferred types.
- Schemas are used in services, not handlers. Use `z.coerce` for query-string numbers and booleans.
- Validation messages reach users: translate them (pass a server `t` into a schema factory, or map errors in the service) — see [localization.md](localization.md#server-code-outside-a-page).
- Zod 4 is the platform's version (peer `zod ^4`): use `z.email()`, `z.url()`.

## Event listeners

A listener receives the event's context object by reference and mutates it:

```ts
import type { CoreEmailContext } from '@dashnex/core';
import { getDeals } from '../services/deal.service.js';

export async function onBeforeEmailRender(context: CoreEmailContext) {
  const service = await getDeals();
  context.params = { ...context.params, openDeals: await service.countOpenDeals() };
}
```

- Register in `listeners: [{ event, handler, priority? }]` on the server or client config (client events in `client.ts`).
- Higher `priority` runs first (default 0).
- Name handlers `on<Event>` and files after the event (`core.before-email-render.ts`).
- A throw inside a listener is caught and logged by the dispatcher; it does not stop the request or other listeners. (Only an emitter that passes `{ throwOnError: true }` to `emit`, since `@dashnex/core` 1.19.0, stops at a throwing listener; see [events.md](events.md#how-emit-behaves).) To reject a request from a `core.*` listener, set `context.response`.
- Listeners that answer every request (`core.request`, `core.route_resolve`) must be fast: no DB calls for paths you don't own.
- Event names, contexts and the platform's public events: [events.md](events.md).

## Emitting events

```ts
export interface DealCreatedContext extends Context {   // Context from '@dashnex/types'
  deal: Deal;
}

await getEvents().emit<DealCreatedContext>('crm.deal_created', { deal });
```

- Name events `<module>.<entity>_<past tense>` (`crm.deal_created`) for facts, `<module>.<things>_get` for collection points other modules fill (`mcp.tools_get`, `system.menu_get`).
- Export the context interface from `server.ts` and document the event in the README; treat it as a public contract (additive changes only).
- Emit after the write succeeds, with the full entity in the context.
- Events are for telling others what happened and for letting them contribute data. Do not use them as commands (see the next section).

## Sharing functionality with other modules

When another module needs your module to *do* something (create a record, check access, send a message), export a typed service accessor and let it call you directly. Do not invent "command" events such as `crm.create_deal` that a listener in your module executes:

```ts
// incorrect — command event: untyped, no return value, errors swallowed by the dispatcher,
// silently does nothing when the module is not installed
await getEvents().emit('crm.create_deal', { contactId, title });

// correct — typed call with a result and real errors (in the other module)
import { getDeals, type Deal } from '@acme/crm';

const deals = await getDeals();
const deal: Deal = await deals.createDeal({ contactId: contact.id, title: 'Renewal' });
```

- Export `getX()` plus the entity, input and context types from `server.ts`.
- The consuming module lists yours in `peerDependencies` (and `devDependencies` for local builds), with the lowest version that has the methods it calls.
- Keep exported service methods stable: add parameters as optional, deprecate before removing.
- Events stay the right tool to *notify* (`crm.deal_created`) — any number of modules may react, and the emitter does not depend on them.

## MCP tools

Register tools from an `mcp.tools_get` listener; the tool handler parses arguments with Zod and calls a service:

```ts
import type { McpToolsGetContext } from '@dashnex/types';
import { hasRole } from '@dashnex/auth';
import { z } from 'zod';
import { getDeals } from '../services/deal.service.js';

const argsSchema = z.object({ title: z.string().min(1), contactId: z.string().min(1) });

export async function onMcpToolsGet(context: McpToolsGetContext) {
  if (!hasRole(context.user, 'admin')) return; // null user = unauthenticated

  context.tools.push({
    name: 'crm_deals_create',
    description: 'Create a deal for a contact',
    inputSchema: {
      type: 'object',
      properties: { title: { type: 'string' }, contactId: { type: 'string' } },
      required: ['title', 'contactId'],
    },
  });
  context.toolHandlers.set('crm_deals_create', async (args) => {
    const service = await getDeals();
    const deal = await service.createDeal(argsSchema.parse(args));

    return { content: [{ type: 'text', text: JSON.stringify({ success: true, deal }) }] };
  });
}
```

Naming, errors, resources and prompts: [mcp.md](mcp.md).

## Background work (waitUntil)

Since `@dashnex/core` 1.11.0 (`context.waitUntil` typed since `@dashnex/types` 1.8.0) — declare `"@dashnex/core": "^1.11.0"` in `peerDependencies`. `waitUntil(promise)` keeps the worker alive until the promise settles, after the response has been sent:

```ts
import { waitUntil } from '@dashnex/core';

export async function trackVisit(request: Request) {
  const service = await getVisits();
  const visit = await service.recordVisit(await request.json());

  waitUntil(service.forwardToAnalytics(visit)); // the response does not wait for this

  return visit;
}
```

- Use it for follow-up work the caller does not need: notifications, emitting events to other modules after the data is saved, forwarding to analytics, cache warming.
- Works in route handlers, services, event listeners, `scheduled` and `queue` handlers — no request context needs to be passed. Handlers can also use `context.waitUntil` (third argument, same function).
- The work gets about 30 seconds after the response. Use a queue ([queues.md](queues.md)) for longer or retryable work.
- A rejected promise is logged as `[dashnex] waitUntil task failed:`; it never reaches the caller. Handle failures inside the task if they matter.
- Work started without `waitUntil` and not awaited is cancelled when the response is sent — never leave a bare un-awaited promise.
- Outside the Workers runtime (CLI commands, tests) the promise just runs un-awaited.
- To stay compatible with apps on an older core, take the function from the handler context and fall back to awaiting: `context?.waitUntil ? context.waitUntil(task) : await task`.

## Request lifecycle

```
API request
  └─ route lookup: registered routes, then core.route_resolve listeners (since core 1.12.0)
       └─ no route → the app's pages (vinext)
  core.request          (set context.response to short-circuit)
  core.route
  core.params           (@dashnex/auth checks roles + guards here → 401 / 403)
  handler(request, params, context)
     └─ throws → core.error   (HttpError / Zod / database errors mapped to responses)
  core.response         (plain value → { success, data, error } JSON)
  → Response
```

- The response listener wraps a returned value as `{ "success": true, "data": <value> }`; failures become `{ "success": false, "error": "<message>" }` ([Style Guide § Response Format](style-guide.md#response-format)).
- Pages follow a separate path: the catch-all page resolves the module page, `system.before_page_load` / `core.before_page_load` run, then the page renders ([pages.md](pages.md)).

## ESM imports

Modules are ES modules. Never use `require()`. Write relative imports with the `.js` extension, as all platform modules do:

```ts
// correct
import { DealCard } from '../components/DealCard.js';
const { scheduled } = await import('./worker.js');

// incorrect
const x = require('./file');
```

JSON imports need the attribute: `import pkg from '../package.json' with { type: 'json' }`.

## Dependencies

Reuse what the webapp provides and declare it in `peerDependencies` (`react`, `react-dom`, `vinext`, `drizzle-orm`, `zod`, `@paralleldrive/cuid2`, the `@dashnex/*` modules you import):

```json
{
  "peerDependencies": {
    "@dashnex/core": "^1.11.0",
    "@dashnex/auth": "^1.10.12",
    "@dashnex/ui": "^1.2.6",
    "drizzle-orm": "^0.45.1",
    "react": "^19.2.8",
    "react-dom": "^19.2.8",
    "vinext": "^1.0.0-beta.9",
    "zod": "^4.0.0"
  }
}
```

Rules: [Style Guide § Dependencies](style-guide.md#dependencies); versions and `minAppVersion`: [module-config.md](module-config.md).
