# DashNex Best Practices

The working patterns behind the [Style Guide](style-guide.md): module file layout, handler/service/model/schema code, listeners and events, sharing code across modules, background work and the request lifecycle. Read before adding a feature to a module or app. The examples form one feature (deals of `@acme/crm`) that you can copy file by file: routes → handlers → service → model → schema.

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
- [Checklist](#checklist)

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
  pages/index.tsx + <Page>.tsx   # page list (package export "./pages") and the pages
  components/
  commands/index.ts      # optional CliCommandConfig[]
  locales/en.json …      # translations
migrations/NNN_name.sql | NNN_name.ts
dashnex.json             # bindings, env (can be {})
public/<module>/…        # optional static files
tests/                   # Vitest, mirrors src/
package.json             # "dashnex": { "minAppVersion" }, exports ".", "./client", "./pages", peerDependencies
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
export { getDeals } from './services/deal.service.js';
export { CRM_EVENTS, type DealCreatedContext } from './types/events.js';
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
    'es-419': () => import('./locales/es-419.json'),
    pt: () => import('./locales/pt.json'),
  },
  routes,
  listeners: [
    { event: 'contacts.contact_created', handler: onContactCreated },
    { event: 'mcp.tools_get', handler: onMcpToolsGet },
  ],
} as ModuleConfig;
```

- Spread `dashnex.json` into the config; take `name`/`version`/`description` from `package.json`.
- Declare `locales` on both `server.ts` and `client.ts` ([localization.md](localization.md)).
- Re-export services, models, schemas and event context types that other modules may use.

## Route definitions

```ts
// src/routes/index.ts
import type { AuthRoute } from '@dashnex/types';
import { createDeal, deleteDeal, getDeal, listDeals, updateDeal } from './deal.js';

export const routes: AuthRoute[] = [
  { path: '/api/acme/crm/deals', methods: ['GET'], roles: ['admin'], handler: listDeals },
  { path: '/api/acme/crm/deals', methods: ['POST'], roles: ['admin'], handler: createDeal },
  { path: '/api/acme/crm/deals/:id', methods: ['GET'], roles: ['admin'], handler: getDeal },
  { path: '/api/acme/crm/deals/:id', methods: ['PATCH'], roles: ['admin'], handler: updateDeal },
  { path: '/api/acme/crm/deals/:id', methods: ['DELETE'], roles: ['admin'], handler: deleteDeal },
];
```

- `['admin']` — admins and owners. Module roles such as `acme_crm:read` are for External API keys: owners don't have them ([auth.md](auth.md#module-roles)). `['user']` — any signed-in user. `[]` or omitted — public: add a rate limit ([abuse-protection.md](abuse-protection.md)).
- Put fixed paths before parameterized ones. Extra checks go in `guards: [...]`. More options (CORS, catch-all paths, `core.route_resolve`): [routes.md](routes.md).

## Route handlers

```ts
// src/routes/deal.ts
import { getDeals } from '../services/deal.service.js';
import type { DealInput, DealUpdate } from '../schemas/deal.schema.js';

// Query values are strings: the service's schema converts and validates them
export async function listDeals(request: Request) {
  const query = Object.fromEntries(new URL(request.url).searchParams);
  const service = await getDeals();

  return service.filterDeals(query);
}

// The service throws HttpError(404)
export async function getDeal(_request: Request, { id }: { id: string }) {
  const service = await getDeals();

  return service.getDealById(id);
}

export async function createDeal(request: Request) {
  const body = (await request.json()) as DealInput;
  const service = await getDeals();

  return { data: await service.createDeal(body), status: 201 };
}

// Load the entity first, then pass it on
export async function updateDeal(request: Request, { id }: { id: string }) {
  const body = (await request.json()) as DealUpdate;
  const service = await getDeals();
  const deal = await service.getDealById(id);

  return service.updateDeal(deal, body);
}

export async function deleteDeal(_request: Request, { id }: { id: string }) {
  const service = await getDeals();
  const deal = await service.getDealById(id);

  await service.deleteDeal(deal);
}
```

- Signature: `(request: Request, params: { ... }, context: AuthContext)`. `params` holds path placeholders; `context` is the shared request context (`context.user` on routes with `roles`, `context.waitUntil`).
- The `as` casts only name the expected shape; the service validates the real value.
- For `roles: ['user']` routes, scope to the caller: load with `service.getUserDeal(context.user!, id)`, which answers 404 for someone else's record.
- Return plain values; throw `HttpError` for known failures. No Zod, no DB, no `try/catch` ([Style Guide § Error Handling](style-guide.md#error-handling)). What each return value becomes: [routes.md](routes.md#responses).

## Services (singleton pattern)

One service class per entity, one accessor per service, instance stored on `globalThis` so every module and bundle shares it:

```ts
// src/services/deal.service.ts
import { getDatabase, getEvents, HttpError, waitUntil } from '@dashnex/core';
import { desc, eq, sql } from 'drizzle-orm';
import { deals, type Deal } from '../models/deal.model.js';
import { dealFilterSchema, dealSchema, dealUpdateSchema, type DealInput, type DealUpdate } from '../schemas/deal.schema.js';
import { CRM_EVENTS, type DealCreatedContext } from '../types/events.js';

declare global {
  var ACME_CRM_DEALS: DealService | undefined;
}

export const getDeals = async (): Promise<DealService> => {
  globalThis.ACME_CRM_DEALS ??= new DealService();

  return globalThis.ACME_CRM_DEALS;
};

export class DealService {
  async filterDeals(query: Record<string, unknown>): Promise<{ deals: Deal[]; total: number }> {
    const { page, perPage, stage } = dealFilterSchema.parse(query);
    const where = stage ? eq(deals.stage, stage) : undefined;
    const db = await getDatabase();
    const [items, counts] = await db.batch([
      db.select().from(deals).where(where).orderBy(desc(deals.createdAt), desc(deals.id)).limit(perPage).offset((page - 1) * perPage),
      db.select({ total: sql<number>`count(*)` }).from(deals).where(where),
    ]);

    return { deals: items, total: counts[0]?.total ?? 0 };
  }

  async getDealById(id: string): Promise<Deal> {
    const db = await getDatabase();
    const [deal] = await db.select().from(deals).where(eq(deals.id, id));
    if (!deal) throw new HttpError('Deal not found', 404);

    return deal;
  }

  async createDeal(input: DealInput): Promise<Deal> {
    const validated = dealSchema.parse(input);
    const db = await getDatabase();
    const [deal] = await db.insert(deals).values(validated).returning();
    if (!deal) throw new Error('Deal was not saved');

    const context: DealCreatedContext = { deal: { ...deal } };
    waitUntil(getEvents().emit(CRM_EVENTS.DEAL_CREATED, context));

    return deal;
  }

  async updateDeal(deal: Deal, input: DealUpdate): Promise<Deal> {
    const validated = dealUpdateSchema.parse(input);
    if (Object.keys(validated).length === 0) return deal;

    const db = await getDatabase();
    const [updated] = await db.update(deals).set(validated).where(eq(deals.id, deal.id)).returning();
    if (!updated) throw new HttpError('Deal not found', 404);

    return updated;
  }

  async deleteDeal(deal: Deal): Promise<void> {
    const db = await getDatabase();
    await db.delete(deals).where(eq(deals.id, deal.id));
  }
}
```

- **Never keep request data in a service field, a module variable or `globalThis`** (the current user, a contact, a locale). One worker serves many visitors at the same time, so one person would get another's data. Pass it as an argument. Caches of settings or public data are fine; give them an expiry, because each worker has its own copy.
- Prefix the global with your namespace and module (`ACME_CRM_DEALS`) so it cannot collide with another module's.
- Call `getDatabase()` inside each method, not in the constructor: it is cheap and resolves the current binding, so the long-lived singleton never holds a stale one.
- `set({})` throws, hence the check for an empty update.
- Error messages users see are translated: `const t = await getTranslations('@acme/crm')` from `@dashnex/core` works in routes, services, listeners, cron and queues since 1.15.0 ([localization.md](localization.md#server-code-outside-a-page)). The examples use plain text to stay short.
- Bulk operations: keep each statement under D1's 100 bound parameters ([database.md](database.md#cloudflare-d1-constraints)).

## Models (Drizzle ORM)

```ts
// src/models/deal.model.ts
import { date } from '@dashnex/core';
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { createId } from '@paralleldrive/cuid2';

export const deals = sqliteTable('acme_crm_deals', {
  id: text('id').primaryKey().$defaultFn(() => createId()),
  contactId: text('contact_id').notNull(),
  title: text('title').notNull(),
  stage: text('stage', { enum: ['new', 'won', 'lost'] }).notNull().default('new'),
  amountCents: integer('amount_cents').notNull().default(0),
  createdAt: date('created_at').notNull().$defaultFn(() => new Date()),
  updatedAt: date('updated_at').notNull().$defaultFn(() => new Date()).$onUpdate(() => new Date()),
}, (table) => [
  index('idx_acme_crm_deals_contact').on(table.contactId),
  index('idx_acme_crm_deals_stage_created').on(table.stage, table.createdAt),
]);

export type Deal = typeof deals.$inferSelect;
export type NewDeal = typeof deals.$inferInsert;
```

- Prefix table and index names with `<namespace>_<address>_`.
- `text(…, { enum })` only types the column; it adds no `CHECK`. Money is whole cents, never `real`.
- The migration that creates the table is written by hand and must match, defaults included. All column rules and the migration: [database.md](database.md#models).

## Schemas (Zod)

```ts
// src/schemas/deal.schema.ts
import { z } from 'zod';

const stage = z.enum(['new', 'won', 'lost']);

// No defaults here: dealUpdateSchema is made from it
const dealFields = z.object({
  contactId: z.string().min(1, 'Contact is required'),
  title: z.string().trim().min(1, 'Title is required').max(255, 'Title is too long'),
  stage,
  amountCents: z.number().int().nonnegative(),
});

export const dealSchema = dealFields.extend({
  stage: stage.default('new'),
  amountCents: dealFields.shape.amountCents.default(0),
});
export type DealInput = z.input<typeof dealSchema>;   // what callers pass: defaulted fields are optional

export const dealUpdateSchema = dealFields.partial();
export type DealUpdate = z.input<typeof dealUpdateSchema>;

export const dealFilterSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(50),
  stage: stage.optional(),
});
```

- One schema file per entity; export the input types. Schemas are used in services, not handlers.
- **Don't call `.partial()` on a schema with defaults**: a field missing from a `PATCH` gets its default, so changing the title would reset `stage` to `new`.
- Query strings: `z.coerce.number()` for numbers, **`z.stringbool()` for booleans**. `z.coerce.boolean()` turns `"false"` into `true`.
- Validation messages reach users: translate them (pass a server `t` into a schema factory, or map errors in the service) — see [localization.md](localization.md#server-code-outside-a-page).
- Zod 4 is the platform's version (peer `zod ^4`): use `z.email()`, `z.url()`.

## Event listeners

A listener receives the event's context object by reference and mutates it:

```ts
// src/listeners/core.before-email-render.ts
import type { CoreEmailContext } from '@dashnex/core';
import { getDeals } from '../services/deal.service.js';

export async function onBeforeEmailRender(context: CoreEmailContext): Promise<void> {
  const service = await getDeals();
  const { total } = await service.filterDeals({ stage: 'new', perPage: '1' });
  context.params = { ...context.params, openDeals: total };
}
```

- Register in `listeners: [{ event, handler, priority? }]` on the server config, or in `client.ts` for browser events. Name handlers `on<Event>` and files after the event.
- Keep them thin, like route handlers: read the context, call a service.
- A throw is caught and logged; it does not stop the request. To reject a request from a `core.*` listener, set `context.response`.
- Listeners that run on every request (`core.request`, `core.route_resolve`, `core.page_resolve`) must be fast: no DB calls for paths you don't own.

Priorities, `throwOnError`, contexts and every public event: [events.md](events.md).

## Emitting events

```ts
// src/types/events.ts
import type { Deal } from '../models/deal.model.js';

export const CRM_EVENTS = {
  DEAL_CREATED: 'acme_crm.deal_created',
} as const;

export interface DealCreatedContext {
  deal: Deal;
}
```

The service above emits it: after the write succeeds, with a copy of the entity, through `waitUntil` so listeners don't slow the response. Export the constants and context types from `server.ts` and document each event in the README. Events announce what happened or collect data; they are never commands (next section). Naming and contract rules: [events.md](events.md#emitting-your-own-events).

## Sharing functionality with other modules

When another module needs your module to *do* something (create a record, check access, send a message), export a typed service accessor and let it call you directly. Do not invent "command" events such as `acme_crm.create_deal` that a listener in your module executes:

```ts
// incorrect — command event: untyped, no return value, errors swallowed by the dispatcher,
// silently does nothing when the module is not installed
await getEvents().emit('acme_crm.create_deal', { contactId, title });

// correct — typed call with a result and real errors (in the other module)
import { getDeals, type Deal } from '@acme/crm';

const deals = await getDeals();
const deal: Deal = await deals.createDeal({ contactId: contact.id, title: 'Renewal' }); // stage and amount have defaults
```

- Export `getX()` plus the entity, input and context types from `server.ts`.
- The consuming module lists yours in `peerDependencies` (and `devDependencies` for local builds), with the lowest version that has the methods it calls.
- Keep exported service methods stable: add parameters as optional, deprecate before removing.
- Events stay the right tool to *notify* (`acme_crm.deal_created`) — any number of modules may react, and the emitter does not depend on them.

## MCP tools

Register tools from an `mcp.tools_get` listener. A tool is a thin wrapper: Zod checks the arguments, a service does the work, and every error is caught, because a thrown message goes straight to the AI client. Copy the `defineTool` helper and the listener from [mcp.md](mcp.md#registering-tools); each tool is then:

```ts
// src/mcp-tools/admin-tools.ts
defineTool({
  name: 'acme_crm_deals_create',
  description: 'Create a deal for a contact. Amounts are in cents.',
  args: dealSchema,
  roles: ['acme_crm:write'],      // what a limited MCP key needs
  run: async (args) => ({ deal: await (await getDeals()).createDeal(args) }),
}),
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
- Pages follow a separate path: the catch-all page resolves the module page, `system.before_page_load` and `system.after_page_load` run, then the page renders ([pages.md](pages.md)).

## ESM imports

Modules are ES modules. Never use `require()`. Write relative imports with the `.js` extension, as all platform modules do:

```ts
// correct
import { DealCard } from '../components/DealCard.js';
const { PortalPage } = await import('./components/PortalPage.js');

// incorrect
const x = require('./file');
```

JSON imports need the attribute: `import pkg from '../package.json' with { type: 'json' }`.

## Dependencies

Reuse what the webapp provides and declare it in `peerDependencies` (`react`, `react-dom`, `vinext`, `drizzle-orm`, `zod`, `@paralleldrive/cuid2`, the `@dashnex/*` modules you import), with the lowest version that has everything you use. A complete `package.json` and the version table: [module-config.md](module-config.md#packagejson). Which libraries are peers: [ui.md](ui.md#libraries).

Rules: [Style Guide § Dependencies](style-guide.md#dependencies).

## Checklist

- [ ] Handlers only read input, load the entity, call a service and return
- [ ] Services validate with Zod, check that the record exists, and keep no request data between calls
- [ ] Table, index, global, event and tool names carry the module's prefix
- [ ] Update schemas have no defaults; query booleans use `z.stringbool()`
- [ ] Events are emitted after the save, through `waitUntil`; no promise is left un-awaited
- [ ] Other modules are called through their exported services, which are peers
