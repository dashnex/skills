# Integration opportunities: External API, MCP, Automations

When and how a review proposes External API endpoints, MCP tools and Automations triggers, conditions and
actions for a module, and the conventions those must follow. Read it for step 6 of a review, or when
deciding which integrations your own module should offer.

## Contents

- [How to decide](#how-to-decide)
- [External API and MCP](#external-api-and-mcp)
- [Automations](#automations)
- [Writing the findings](#writing-the-findings)

## How to decide

Decide yourself — never ask whether to propose. Each part ends in either a concrete proposal (one
finding) or one line for the report: "Not needed — <reason>".

Integration findings are always **low**, area `integration`, written as `Consider:`. They are
suggestions: they never block approval and never change the verdict.

From the inventory of the module (step 2 of the review), note:

- its own tables and what records they hold;
- the actions its admin pages offer (create, edit, send, sync, generate, publish, approve, refund);
- stats or reports it computes;
- whether it already listens to `api.routes_get` (External API, `@dashnex/api`) or `mcp.tools_get` /
  `mcp.resources_get` (`@dashnex/mcp`);
- whether it works with contacts (creates or looks them up, stores a `contactId`, acts on a known
  customer or visitor) and whether it already listens to `automations.triggers_get` /
  `automations.conditions_get` / `automations.actions_get`.

## External API and MCP

Apps ship `@dashnex/api` (External API under `/api/v1/`, Bearer API keys, roles, OpenAPI at
`/api/v1/docs.json`) and `@dashnex/mcp` (MCP server at `/api/mcp` for AI agents). Any module plugs into
both by listening to `api.routes_get` and `mcp.tools_get`. Mechanics:
[external-api.md](../../dashnex/references/external-api.md), [mcp.md](../../dashnex/references/mcp.md).

**Propose when** the module owns business records or actions an owner would want from other systems or an
AI agent:

- its own tables hold records owners work with (leads, bookings, tickets, form submissions, orders,
  inventory, posts, reviews, campaigns) → list / get / create / update (delete only where the admin UI
  offers it);
- its admin pages run actions automation would trigger (send, sync now, generate, publish, approve,
  refund) → one endpoint / tool per action;
- it computes stats or reports owners look at → a read-only `get_stats`-style endpoint / tool.

**Don't propose when** there is nothing worth automating: purely presentational modules (widgets, themes,
page sections, embeds), settings-only modules, connectors that only forward data elsewhere (the source of
truth is the other service), tiny utilities, or data that is only per-visitor or short-lived. Write "Not
needed — <reason>".

**When the module already has them:** check its main records and actions are covered and propose only
real gaps; check the existing ones follow the conventions below (naming gaps are part of the same finding,
not separate ones). Their auth, validation and data exposure belong to the security review (ingress).

Conventions to put in the proposal:

- **External API:** each endpoint as `METHOD /<namespace>/<address>/<resource>` (served at
  `/api/v1/<namespace>/…`; released paths stay), with roles `<namespace>_<address>:read` / `<namespace>_<address>:write` (`acme_bookings:read`) declared in
  `dashnex.json` `roles` (`write` inherits `read`), Zod `requestBody` / `responses` plus `summary` and
  `tag` so it shows in the OpenAPI docs. Handlers stay thin: parse, call the module's service, return
  (Style Guide § External API endpoints).
- **MCP:** each tool as `<namespace>_<address>_<action>` (e.g. `acme_bookings_list`, `acme_bookings_cancel`; released names stay) with a
  one-line description and its main inputs; registered only for users with the right role
  (`hasRole(context.user, 'admin')` for owner tools; `user` tools only for the signed-in person's own
  data); with the `roles` a limited key needs, the same read / write roles as the External API
  ([mcp.md](../../dashnex/references/mcp.md#permissions-of-mcp-keys)); handlers call services and return
  `{ content: [{ type: 'text', text: JSON.stringify(result) }] }` (Style Guide § MCP Tools).
- `<namespace>` is the package scope without `@` — the same one as
  [§ Marketplace: namespace](marketplace-rules.md#namespace).
- The listeners only fire when the app has `@dashnex/api` / `@dashnex/mcp`. Their types come from
  `@dashnex/types` and the listeners use string event names, so the module needs no dependency on either
  package. Only when it imports `@dashnex/mcp` runtime exports does it list it as an optional peer
  (`peerDependenciesMeta: { "@dashnex/mcp": { "optional": true } }`) imported dynamically.

## Automations

Automations (`@dashnex/emails`, Admin → Automations) run a workflow per contact: a **trigger** enrolls the
contact, then **conditions** branch yes/no and **actions** run. Modules add their own building blocks.
Mechanics: [automations.md](../../dashnex/references/automations.md).

- **Server** (`server` entry listeners):
  - `automations.triggers_get` → push `{ type, name, description, configSchema, match(triggerConfig, eventData) }`;
  - `automations.conditions_get` → push `{ type, name, description, configSchema, evaluate(ctx) → boolean }`;
  - `automations.actions_get` → push `{ type, name, description, configSchema, validateConfig?, execute(ctx) → void | { wait: Date } }`.
  - `configSchema` is a Zod schema; `ctx` (`StepExecutionContext`) has `contactId`, `config`,
    `automationId`, `enrollmentId` and `services.getContacts()`. Types `AutomationTriggerDefinition`,
    `AutomationConditionDefinition`, `AutomationActionDefinition` from `@dashnex/emails`.
- **Client** (`client` entry listeners, same event names): push `{ type, name, icon, component, validate }`;
  `component` is the step's config editor in the workflow builder (`StepComponentProps`: `config`,
  `onChange`, `disabled`, `showErrors`).
- **Firing a trigger:** when the event happens, the module calls
  `(await getAutomations()).enroll(contact, '<type>', eventData)` (`getAutomations` from
  `@dashnex/emails`); the trigger's `match` decides which automations it starts.

**Propose when** the module's logic touches a contact. Look for:

- **Triggers** — things that happen to a contact in the module: booked / cancelled, form or survey
  submitted, course or lesson completed, review left, ticket opened / closed, quote accepted, payment
  failed, score or points threshold reached, subscribed to the module's own list.
- **Conditions** — yes/no facts the module knows about a contact: has an upcoming booking, completed
  lesson X, score above N, has an open ticket, is a member of a module group.
- **Actions** — things the module can do for a contact: enroll in a course, create a ticket or task,
  grant or revoke access, add points, send an SMS / message through the module's channel, push the contact
  to the module's outside service.

Pick only what makes sense for owners (typically 1–4 triggers, 0–3 conditions, 0–3 actions). Don't propose
what Automations already has (triggers `tag_added`, `contact_created`; condition `has_tag`; actions
`wait`, `send_email`, `add_tag`) or what a tag rule already covers.

**Don't propose when** the module never works with contacts (anonymous visitors only, site-wide settings,
presentational widgets, admin-only tools): "Not needed — no contact-related logic". **When it already
registers some:** check the conventions and propose only real gaps.

Conventions to put in the proposal — list each item with its `type`, a one-line description and its
config fields, plus:

- `type` is `<namespace>_<event_or_action>` (e.g. `acme_booking_created`, `acme_has_upcoming_booking`,
  `acme_enroll_in_course`) so it can't clash with other modules; `name` / `description` localized like
  the module's other strings.
- Fire triggers only after the module's own record is saved; on public routes run it after the response
  with `waitUntil` (`@dashnex/core` ≥ 1.11.0). Pass the fields `match` needs in `eventData` (e.g.
  `{ serviceId }` so an owner can pick "booking for service X").
- `evaluate` / `execute` call the module's services (no raw SQL in the plugin), return quietly when the
  contact or record no longer exists, and are safe to run twice for the same enrollment.
- `@dashnex/emails` as an optional peer (`">=1.9.1"`, `peerDependenciesMeta: { optional: true }`); import
  `getAutomations` dynamically so the module still works in apps without Automations — the
  `automations.*` listeners simply never fire there:

```ts
const fireBookingCreated = async (contact: { id: string }, booking: Booking): Promise<void> => {
  try {
    const { getAutomations } = await import('@dashnex/emails');
    await (await getAutomations()).enroll(contact, 'acme_booking_created', { serviceId: booking.serviceId });
  } catch {
    // @dashnex/emails not installed: no automations to start
  }
};
```

## Writing the findings

- **One** finding for External API + MCP (or two — one each — when they propose different things), and
  **one** separate finding for Automations.
- Severity **low**, area `integration`, `Consider:`. Be concrete: based on the module's real tables and
  actions, no generic advice.
- Name the DashNex docs pages by title ("External API", "MCP", "Automations").

Example:

```
low | integration | src/server.ts | Offer bookings through External API and MCP | Owners manage bookings only in Admin → Bookings; other systems and AI agents can't list or cancel them. | Consider: External API GET /acme/bookings, GET /acme/bookings/:id, POST /acme/bookings/:id/cancel (roles acme_bookings:read / acme_bookings:write in dashnex.json, Zod requestBody/responses, summary, tag); MCP tools acme_bookings_list (status, from, to), acme_bookings_cancel (bookingId, reason) for admins; handlers call BookingService.
```

In the report's "API, MCP and Automations" section, each surface gets one line: "Proposed — see finding
#N" (what it would let owners automate), "Already provided — <what exists>" (plus "gaps in #N"), or "Not
needed — <reason>" ([report-format.md](report-format.md#report-template)).
