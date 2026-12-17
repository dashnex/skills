# MCP tools, resources and prompts

Read this when a module should let AI agents (Claude, Cursor, ChatGPT, custom agents) read its data or run its actions through the app's MCP server, or when reviewing a module's existing MCP tools.

## Contents

- How the MCP server works
- Dependencies and types
- Registering tools
- Naming and access rules
- Handler rules
- Input schema
- Resources and prompts
- Testing with curl
- Checklist

## How the MCP server works

`@dashnex/mcp` (a platform module installed in apps) serves one MCP-over-HTTP endpoint:

```
POST /api/mcp          JSON-RPC 2.0, protocolVersion "2024-11-05"
Authorization: Bearer mcp_sk_...   (optional)
```

| Method | What the server does |
|--------|----------------------|
| `initialize` | Returns capabilities `{ tools, resources, prompts }` and server info |
| `tools/list` | Emits `mcp.tools_get`, returns `context.tools` |
| `tools/call` | Emits `mcp.tools_get`, runs `context.toolHandlers.get(name)(arguments)` |
| `resources/list` / `resources/read` | Emits `mcp.resources_get`, returns / runs by `uri` |
| `prompts/list` / `prompts/get` | Emits `mcp.prompts_get`, returns / runs by `name` |

Facts that shape how you write tools:

- **Authentication is MCP keys only.** A user creates `mcp_sk_…` keys in their account (Account → Agents tab). Session cookies are not accepted. A key resolves to `{ id, username, roles, keyId }` with the owner's **current** roles, so demoting a user immediately shrinks what their keys can see.
- **No key (or an invalid key) → `context.user === null`.** The endpoint enforces no access control itself. Every listener decides what to push based on `context.user`.
- **The event is emitted on every request**, including each `tools/call`. Keep listeners cheap: role checks and `push`/`set` only; no queries for admin tools.
- **Unknown tool** → JSON-RPC error `-32601 Tool not found: <name>`. **A handler that throws** → JSON-RPC error `-32603` with `err.message` (the message reaches the AI client, so never throw internal details).
- The server's own tools are `mcp_ping` (public) and `mcp_get_webapp_info` (role `user`); `@dashnex/system` adds `mcp_realtime_emit` (admin).

## Dependencies and types

All MCP types live in `@dashnex/types` (since 1.0.1). A module that only listens to the events needs **no dependency on `@dashnex/mcp`**: register the listener with the string event name. When `@dashnex/mcp` is not installed in an app, the event is never emitted and your tools simply do not exist.

```ts
import type {
  McpToolsGetContext, McpResourcesGetContext, McpPromptsGetContext,
  McpTool, McpResource, McpPrompt, McpContextUser,
  McpToolCallHandler, McpResourceReadHandler, McpPromptGetHandler,
} from '@dashnex/types'
```

Only import from `@dashnex/mcp` if you need its runtime exports (`MCP_EVENT_TOOLS_GET`, `MCP_EVENT_RESOURCES_GET`, `MCP_EVENT_PROMPTS_GET`, `aggregateTools(user)`, `aggregateResources(user)`, `aggregatePrompts(user)`). Then declare it as an optional peer and import it dynamically in `try/catch`; see [module-config.md](module-config.md). Prefer the string event names instead.

## Registering tools

File layout used by every first-party module:

```
src/listeners/mcp.tools-get.ts      one listener: checks the user, calls register functions
src/mcp-tools/admin-tools.ts        registerAdminTools(ctx): calls each admin register function
src/mcp-tools/user-tools.ts         registerUserTools(ctx, { ... }): self-service tools
src/mcp-tools/<namespace>-<action>.ts   one register<Tool>(ctx) per tool: descriptor + handler
src/mcp-tools/util.ts               toolOk / toolErr helpers
```

```ts
// src/server.ts
import { onMcpToolsGet } from './listeners/mcp.tools-get.js'

export default {
  // ...
  listeners: [
    { event: 'mcp.tools_get', handler: onMcpToolsGet },
  ],
} as ModuleConfig
```

```ts
// src/listeners/mcp.tools-get.ts
import type { McpToolsGetContext } from '@dashnex/types'
import { hasRole, type User } from '@dashnex/auth'
import { registerAdminTools } from '../mcp-tools/admin-tools.js'
import { registerUserTools } from '../mcp-tools/user-tools.js'

export async function onMcpToolsGet(context: McpToolsGetContext): Promise<void> {
  if (!context.user) return

  const user = context.user as User

  if (hasRole(user, 'admin')) {
    registerAdminTools(context)
  }

  if (hasRole(user, 'user')) {
    registerUserTools(context, { user })
  }
}
```

```ts
// src/mcp-tools/util.ts
import type { McpToolCallHandler } from '@dashnex/types'

export type ToolResult = Awaited<ReturnType<McpToolCallHandler>>

export function toolOk(data: Record<string, unknown>): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify({ success: true, ...data }, null, 2) }] }
}

export function toolErr(message: string): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify({ success: false, error: message }, null, 2) }] }
}
```

```ts
// src/mcp-tools/acme-bookings-cancel.ts
import type { McpToolsGetContext } from '@dashnex/types'
import { z } from 'zod'
import { getBookings } from '../services/booking.service.js'
import { toolOk, toolErr } from './util.js'

const argsSchema = z.object({
  bookingId: z.string().min(1),
  reason: z.string().max(500).optional(),
})

export function registerAcmeBookingsCancel(context: McpToolsGetContext): void {
  context.tools.push({
    name: 'acme_bookings_cancel',
    description: 'Cancel a booking by id. The customer gets the cancellation email.',
    inputSchema: {
      type: 'object',
      properties: {
        bookingId: { type: 'string', description: 'Booking id' },
        reason: { type: 'string', description: 'Optional reason shown to the customer' },
      },
      required: ['bookingId'],
    },
  })

  context.toolHandlers.set('acme_bookings_cancel', async (args) => {
    const parsed = argsSchema.safeParse(args)
    if (!parsed.success) return toolErr(parsed.error.issues.map((i) => i.message).join(', '))

    const service = await getBookings()
    const booking = await service.getById(parsed.data.bookingId)
    if (!booking) return toolErr('Booking not found')

    const cancelled = await service.cancel(booking, parsed.data.reason)

    return toolOk({ booking: cancelled })
  })
}
```

## Naming and access rules

- **Name** every tool `<namespace>_<resource>_<action>` in snake_case, where `<namespace>` is the module's package scope without `@` (e.g. `acme_bookings_list`, `acme_bookings_get`, `acme_bookings_cancel`, `acme_get_stats`). First-party modules use their module key (`contacts_get`, `offers_create`). Names share one map per request: a duplicate name silently replaces another module's handler.
- **Self-service tools** that act on the caller's own data use `my`: `acme_my_bookings`, `acme_cancel_my_booking`.
- **Register a tool only for users allowed to call it.** The registration check *is* the authorization: `tools/call` only finds handlers that the listener registered for this user. Do not register then check inside the handler.

| Audience | Gate | Typical tools |
|----------|------|---------------|
| Owner / back office | `hasRole(user, 'admin')` (owner inherits admin) | list/get/create/update/delete records, stats, actions from admin pages |
| Module staff role | `hasRole(user, '<namespace>:write')` etc. (roles from `dashnex.json`) | same as admin, for delegated staff |
| Signed-in member | `hasRole(user, 'user')` + scope every query to `user.id` | `acme_my_bookings`, `acme_cancel_my_booking` |
| Public (no key) | none | only data already public on the site; almost never needed |

- User tools never take a user id or contact id argument; resolve the subject from `context.user` when registering (contacts passes `{ contact }` into `registerUserTools`) or inside the handler.
- Mirror the admin UI: expose delete only where the admin pages offer it, and the same validation the HTTP routes apply.

## Handler rules

Style Guide § MCP Tools: tools are thin wrappers, like route handlers.

- Parse `args` with a Zod schema (`safeParse`, return `toolErr` on failure). Some clients send arrays/objects as JSON strings; accept both (`typeof v === 'string' ? JSON.parse(v) : v` inside `z.preprocess`).
- Call the module's service methods. No database queries, no business logic, no `fetch` in the tool file.
- Return `{ content: [{ type: 'text', text: JSON.stringify(result) }] }`. First-party tools return `{ success: true, ... }` / `{ success: false, error }` in that text; follow it so agents can read results consistently.
- Return expected failures (not found, validation, limits) as `toolErr(...)`; let only unexpected errors throw.
- Never return secrets, password hashes, API keys or other users' private data. Return only the fields an owner sees in the admin UI.
- Keep responses small: paginate lists (`limit` default 20–50, `offset`/`cursor`), return ids the agent can pass to the next tool.
- Write `description` for the AI: what the tool does, side effects ("sends an email", "charges the card"), what ids it expects and where to get them ("use acme_bookings_list to find ids").

## Input schema

`inputSchema` is a JSON Schema subset typed as `McpToolInputSchema`:

```ts
interface McpToolInputSchema {
  type: 'object'
  properties?: Record<string, McpToolInputSchemaProperty>
  required?: string[]
}
interface McpToolInputSchemaProperty {
  type?: string            // 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object'
  description?: string
  enum?: string[]
  items?: unknown          // for arrays, e.g. { type: 'string' }
  properties?: Record<string, McpToolInputSchemaProperty>
  required?: string[]
}
```

Use `{ type: 'object', properties: {} }` for tools without arguments. Describe every property; state formats (ISO date, cents, E.164) in the description. The schema is documentation for the agent only; the Zod schema in the handler is the validation.

## Resources and prompts

Same pattern: listen to `mcp.resources_get` / `mcp.prompts_get`, push the descriptor, set the handler under the same key.

```ts
import type { McpResourcesGetContext, McpPromptsGetContext } from '@dashnex/types'
import { hasRole, type User } from '@dashnex/auth'

export async function onMcpResourcesGet(context: McpResourcesGetContext): Promise<void> {
  if (!context.user || !hasRole(context.user as User, 'admin')) return

  const uri = 'acme://bookings/policy'
  context.resources.push({ uri, name: 'Booking policy', description: 'Current cancellation policy', mimeType: 'text/markdown' })
  context.resourceHandlers.set(uri, async () => {
    const policy = await (await getBookings()).getPolicyMarkdown()

    return { contents: [{ uri, mimeType: 'text/markdown', text: policy }] }
  })
}

export async function onMcpPromptsGet(context: McpPromptsGetContext): Promise<void> {
  if (!context.user || !hasRole(context.user as User, 'admin')) return

  context.prompts.push({
    name: 'acme_weekly_report',
    description: 'Summarize last week of bookings',
    arguments: [{ name: 'week', description: 'ISO week, e.g. 2026-W50', required: false }],
  })
  context.promptHandlers.set('acme_weekly_report', async (args) => ({
    messages: [{ role: 'user', content: { type: 'text', text: `Use acme_get_stats for ${args.week ?? 'last week'} and summarize it.` } }],
  }))
}
```

| Capability | Handler signature | Must return |
|------------|-------------------|-------------|
| Tool | `(args: Record<string, unknown>) => Promise<...>` | `{ content: Array<{ type: 'text'; text: string }> }` |
| Resource | `() => Promise<...>` (keyed by `uri`) | `{ contents: Array<{ uri; mimeType?; text?; blob? }> }` |
| Prompt | `(args: Record<string, string>) => Promise<...>` (keyed by `name`) | `{ messages: Array<{ role: 'user' \| 'assistant'; content: { type: 'text'; text } }> }` |

Resource URIs use the module namespace as scheme (`acme://...`). Most modules need only tools.

## Testing with curl

Create a key in the running app (Account → Agents), then:

```bash
KEY=mcp_sk_...
URL=$APP_URL/api/mcp   # APP_URL = the URL `dashnex dev` prints, or the deployed app

curl -s $URL -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | jq '.result.tools[].name'

curl -s $URL -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"acme_bookings_get","arguments":{"bookingId":"bk_1"}}}'
```

Also call `tools/list` without the header and with a non-admin user's key to prove the gating. In unit tests, build a context `{ user, tools: [], toolHandlers: new Map() }`, call the listener, assert which names were registered, then call `toolHandlers.get(name)!(args)` with services mocked.

## Checklist

- [ ] Listener registered in `server.ts` for `mcp.tools_get` (string event name, no hard dependency on `@dashnex/mcp`).
- [ ] Every tool name is `<namespace>_...`, snake_case, unique.
- [ ] Registration is gated by role; user tools scoped to the caller; nothing sensitive is public.
- [ ] Handlers: Zod-parse args, call services, return `{ content: [{ type: 'text', text: JSON.stringify(...) }] }`.
- [ ] Listener does no work for users who get no tools; no DB queries for admin registration.
- [ ] Descriptions explain side effects and where ids come from; lists are paginated.
- [ ] README lists the tools and who can use them (see the module README guide).

Related: [external-api.md](external-api.md) (same records for non-AI integrations), [auth.md](auth.md) (roles, `hasRole`), [events.md](events.md) (listeners), [style-guide.md](style-guide.md) § MCP Tools.
