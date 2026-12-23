# MCP tools, resources and prompts

Read this when a module should let AI agents (Claude, Cursor, ChatGPT, custom agents) read its data or run its actions through the app's MCP server, or when reviewing a module's existing MCP tools.

## Contents

- How the MCP server works
- Dependencies and types
- Registering tools
- Naming and access rules
- Permissions of MCP keys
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

- **Authentication is MCP keys only.** A user creates `mcp_sk_…` keys in their account (Account → Agents tab; owners and admins: Settings → Agents). Session cookies are not accepted. A key resolves to `{ id, username, roles, keyId, keyRoles }` with the owner's **current** roles, so demoting a user immediately shrinks what their keys can see.
- **A key also has its own permissions and optional start and end dates** (`@dashnex/mcp` 1.3.0). The server hides and refuses what the key's permissions don't cover, using the `roles` you put on each tool: [Permissions of MCP keys](#permissions-of-mcp-keys). Outside its dates a key gets 401.
- **No key (or an invalid key) → `context.user === null`.** Every listener decides what to push based on `context.user`; the server only narrows that for limited keys.
- **The event is emitted on every request**, including each `tools/call`. Keep listeners cheap: role checks and `push`/`set` only; no queries for admin tools.
- **Unknown tool** → JSON-RPC error `-32601 Tool not found: <name>`. **A handler that throws** → JSON-RPC error `-32603` with `err.message`, so the AI client sees it: catch errors in the tool ([Handler rules](#handler-rules)).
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

```
src/listeners/mcp.tools-get.ts   one listener: checks the user, registers the tools
src/mcp-tools/util.ts            defineTool helper (copy it from below)
src/mcp-tools/admin-tools.ts     tools for owners and admins
src/mcp-tools/user-tools.ts      tools for a signed-in member's own data
```

The examples add tools to the deals feature of [best-practices.md](best-practices.md).

```ts
// src/server.ts
import { onMcpToolsGet } from './listeners/mcp.tools-get.js'

export default {
  // ...
  listeners: [{ event: 'mcp.tools_get', handler: onMcpToolsGet }],
} as ModuleConfig
```

```ts
// src/listeners/mcp.tools-get.ts
import { hasRole, type User } from '@dashnex/auth'
import type { McpToolsGetContext } from '@dashnex/types'
import { adminTools } from '../mcp-tools/admin-tools.js'
import { userTools } from '../mcp-tools/user-tools.js'

export async function onMcpToolsGet(context: McpToolsGetContext): Promise<void> {
  if (!context.user) return                 // no valid key

  const user = context.user as User
  if (hasRole(user, 'admin')) adminTools.forEach((register) => register(context, user))
  if (hasRole(user, 'user')) userTools.forEach((register) => register(context, user))
}
```

```ts
// src/mcp-tools/util.ts
import type { User } from '@dashnex/auth'
import { HttpError } from '@dashnex/core'
import type { McpToolCallHandler, McpToolInputSchema, McpToolsGetContext } from '@dashnex/types'
import { z } from 'zod'

type ToolResult = Awaited<ReturnType<McpToolCallHandler>> & { isError?: true }

const toResult = (payload: Record<string, unknown>): ToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(payload) }],
})
const toFailure = (error: string): ToolResult => ({ ...toResult({ success: false, error }), isError: true })

/** One tool: its `inputSchema` is made from the Zod schema that checks its arguments. */
export function defineTool<S extends z.ZodObject>(tool: {
  name: string
  description: string
  args: S
  /** What a limited MCP key needs; any one of them is enough. */
  roles: string[]
  run: (args: z.output<S>, user: User) => Promise<Record<string, unknown>>
}) {
  const inputSchema = z.toJSONSchema(tool.args, { io: 'input' }) as McpToolInputSchema   // once, at load

  return (context: McpToolsGetContext, user: User): void => {
    context.tools.push({ name: tool.name, description: tool.description, inputSchema, roles: tool.roles })
    context.toolHandlers.set(tool.name, async (args) => {
      try {
        return toResult({ success: true, ...(await tool.run(tool.args.parse(args), user)) })
      } catch (error) {
        if (error instanceof z.ZodError) return toFailure(z.prettifyError(error))
        if (error instanceof HttpError && error.status < 500) return toFailure(error.message)
        console.error(`MCP tool ${tool.name} failed`, error)
        return toFailure('Something went wrong')     // never the real message: it can hold SQL and data
      }
    })
  }
}
```

```ts
// src/mcp-tools/admin-tools.ts
import { z } from 'zod'
import { dealFilterSchema, dealSchema } from '../schemas/deal.schema.js'
import { getDeals } from '../services/deal.service.js'
import { defineTool } from './util.js'

const dealId = z.string().min(1).describe('Deal id, from acme_crm_deals_list')

export const adminTools = [
  defineTool({
    name: 'acme_crm_deals_list',
    description: 'List deals, newest first, with the total count. Use `page` for more.',
    args: dealFilterSchema,
    roles: ['acme_crm:read'],
    run: async (args) => (await getDeals()).filterDeals(args),
  }),
  defineTool({
    name: 'acme_crm_deals_create',
    description: 'Create a deal for a contact. Amounts are in cents.',
    args: dealSchema.extend({ contactId: dealSchema.shape.contactId.describe('Contact id, from contacts_get') }),
    roles: ['acme_crm:write'],
    run: async (args) => ({ deal: await (await getDeals()).createDeal(args) }),
  }),
  defineTool({
    name: 'acme_crm_deals_delete',
    description: 'Delete a deal permanently. Ask the user to confirm first.',
    args: z.object({ dealId }),
    roles: ['acme_crm:write'],
    run: async (args) => {
      const service = await getDeals()
      await service.deleteDeal(await service.getDealById(args.dealId))

      return { deleted: args.dealId }
    },
  }),
]
```

```ts
// src/mcp-tools/user-tools.ts
import { getContacts } from '@dashnex/contacts'
import { HttpError } from '@dashnex/core'
import { z } from 'zod'
import { getDeals } from '../services/deal.service.js'
import { defineTool } from './util.js'

export const userTools = [
  defineTool({
    name: 'acme_crm_my_deals',
    description: "List the signed-in person's own deals.",
    args: z.object({}),                                       // no user or contact id here
    roles: ['acme_crm:my:read'],
    run: async (_args, user) => {
      const contact = await (await getContacts()).getContactByUser(user)
      if (!contact) throw new HttpError('You have no contact record', 404)

      return { deals: await (await getDeals()).listContactDeals(contact.id) }
    },
  }),
]
```

`listContactDeals(contactId)` is a service method you add: every query for a member filters by their contact. This file needs `@dashnex/contacts` in `peerDependencies`.

## Naming and access rules

- **Name** every tool `<namespace>_<address>_<resource>_<action>` in snake_case: `acme_crm_deals_list` for `@acme/crm`, `acme_bookings_list` for `@acme/bookings` (a dash in the package name becomes `_`). First-party modules use their module key (`contacts_get`, `offers_create`). Use only letters, digits and `_`, at most 64 characters: AI clients refuse other names. All modules share one list: on a duplicate name the last handler wins and the tool is listed twice, which some clients refuse altogether.
- **Self-service tools** that act on the caller's own data have `my` in the name: `acme_crm_my_deals`.
- **Register a tool only for users allowed to call it.** The registration check *is* the authorization: `tools/call` only finds handlers that the listener registered for this user. Do not register then check inside the handler.

| Audience | Gate | Typical tools |
|----------|------|---------------|
| Owner / back office | `hasRole(user, 'admin')` (owner inherits admin) | list/get/create/update/delete records, stats, actions from admin pages |
| Module role | `hasRole(user, ['admin', '<namespace>_<address>:write'])` — always with `admin`, which doesn't include module roles ([auth.md](auth.md#module-roles)) | same as admin |
| Signed-in member | `hasRole(user, 'user')` + scope every query to the caller | `acme_crm_my_deals` |
| Public (no key) | none | only data already public on the site; almost never needed |

- User tools never take a user id or contact id argument: find the person from the key's user, as above. For a single record, load it by id **and** contact, and answer 404 for someone else's.
- Mirror the admin UI: expose delete only where the admin pages offer it, and the same validation the HTTP routes apply.

## Permissions of MCP keys

Since `@dashnex/mcp` 1.3.0 (`roles` typed since `@dashnex/types` 1.11.0). When someone creates a key, they choose its permissions from the `roles` of the tools they can already use. A key can use a tool when **both** its owner passes your listener's check and the key's permissions cover the tool's `roles`.

| `roles` on a tool, resource or prompt | Which keys may use it |
|---|---|
| `['acme_crm:read']` | Keys with that role or one that includes it. With several roles, any one is enough |
| `[]` | Every key |
| not set | Only keys without limits, and keys granted "Tools without a declared permission" |

- **Set `roles` on everything you register.** Without it, a limited key can use the tool only together with every other undeclared tool in the app.
- **Read role for tools that only read, write role for tools that change, send or delete anything.** A write tool under a read role gives a "read-only" key write access. The same roles protect your [External API](external-api.md) endpoints.
- **`<namespace>_<address>:my:read` and `:my:write`** for the caller's own data, so a key for one's own orders doesn't open the back office.
- Declare the roles in `dashnex.json`, with write including read:

  ```json
  "roles": {
    "acme_crm:write": ["acme_crm:read"],
    "acme_crm:read": [],
    "acme_crm:my:read": []
  }
  ```
- `roles` **doesn't replace** the check in your listener: that one decides what the key's owner may do. Never use `owner`, `admin` or `user` in `roles`; a key can't be granted them.
- When what a tool may do depends on its arguments, read the key's permissions from `context.user.keyRoles` (`string[]`; `null` or absent: no limits).
- The server doesn't send `roles` to AI clients. A call outside the permissions returns JSON-RPC error `-32003` and your handler doesn't run.
- Keys created before permissions existed have no limits until their owner edits them.
- Older `@dashnex/mcp` versions ignore `roles`, so you can add them without raising a peer version.

A test that lists every tool with its roles catches a forgotten or wrong one:

```ts
expect(Object.fromEntries(context.tools.map((tool) => [tool.name, tool.roles]))).toEqual({
  acme_crm_deals_list: ['acme_crm:read'],
  acme_crm_deals_create: ['acme_crm:write'],
  acme_crm_deals_delete: ['acme_crm:write'],
  acme_crm_my_deals: ['acme_crm:my:read'],
})
```

## Handler rules

Style Guide § MCP Tools: tools are thin wrappers, like route handlers.

- Parse arguments with Zod and call the module's service methods. No database queries, no business logic, no `fetch` in the tool file. Reuse the service's schemas where they fit.
- Return `{ content: [{ type: 'text', text: JSON.stringify(result) }] }`, with `{ success: true, ... }` or `{ success: false, error }` as the result. Failures also set `isError: true`, so the agent knows the call failed.
- **Catch every error in the tool.** The server sends a thrown error's message to the AI client as it is, and a database error's message contains the SQL and its values. `defineTool` passes on Zod and `HttpError` (4xx) messages and hides the rest. A duplicate row isn't turned into a 409 here, as it is in routes: check for it in the service and throw `HttpError`.
- **Use `context.user`, not `getUser(request)`**: core knows no signed-in user during an MCP call, because the key isn't a session. Its fields are `id`, `username`, `roles`, `keyId` and `keyRoles`; load anything else through a service.
- Some clients send lists and objects as JSON text. Accept both, and keep `.optional()` outside, or the field is listed as required:

  ```ts
  const fromJson = (value: unknown) => {
    if (typeof value !== 'string') return value
    try { return JSON.parse(value) } catch { return value }     // let Zod report it
  }
  const tags = z.preprocess(fromJson, z.array(z.string())).optional()
  ```
- **Limit tools that cost money or send something** (AI calls, emails, SMS) with `consumeRateLimit`, keyed by `user.id`: an agent can call a tool hundreds of times ([abuse-protection.md](abuse-protection.md)). The server has no limit of its own.
- Never return secrets, password hashes, API keys or other users' private data. Return only the fields an owner sees in the admin UI.
- Keep responses small: paginate lists (`page` and `perPage`, default 20–50), return ids the agent can pass to the next tool.
- Write `description` for the AI: what the tool does, side effects ("sends an email", "charges the card"), what ids it expects and where to get them ("from acme_crm_deals_list").

## Input schema

`inputSchema` is plain JSON Schema: a Zod object can't be passed as is. Write one Zod schema with `.describe()` on every field whose meaning isn't obvious and let `defineTool` (above) convert it, so the agent sees the same rules the handler checks. Needs Zod 4.

- Keep `{ io: 'input' }`: without it, fields with a default are listed as required.
- `z.date()` can't be converted and throws when the module loads. Use `z.iso.date()` or `z.iso.datetime()`.
- In a schema written for a tool, use `z.number()` and `z.boolean()`: arguments arrive as JSON. A filter schema with `z.coerce.number()` works too; `z.stringbool()` doesn't, because it refuses a real `true`.
- `.refine()` rules aren't in the result; state them in the description.

A schema written by hand is fine too. The type is `McpToolInputSchema`:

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

Use `{ type: 'object', properties: {} }` for tools without arguments. Describe every property; state formats (ISO date, cents, E.164) in the description. The server doesn't check arguments against it: the handler must still parse them with Zod.

## Resources and prompts

Same pattern: listen to `mcp.resources_get` / `mcp.prompts_get`, push the descriptor, set the handler under the same key.

```ts
import type { McpResourcesGetContext, McpPromptsGetContext } from '@dashnex/types'
import { hasRole, type User } from '@dashnex/auth'
import { getCrmSettings } from '../services/settings.service.js'

export async function onMcpResourcesGet(context: McpResourcesGetContext): Promise<void> {
  if (!context.user || !hasRole(context.user as User, 'admin')) return

  const uri = 'acme://crm/discount-policy'
  context.resources.push({ uri, name: 'Discount policy', description: 'Which discounts sales may offer', mimeType: 'text/markdown', roles: ['acme_crm:read'] })
  context.resourceHandlers.set(uri, async () => {
    const policy = await (await getCrmSettings()).getDiscountPolicy()

    return { contents: [{ uri, mimeType: 'text/markdown', text: policy }] }
  })
}

export async function onMcpPromptsGet(context: McpPromptsGetContext): Promise<void> {
  if (!context.user || !hasRole(context.user as User, 'admin')) return

  context.prompts.push({
    name: 'acme_crm_weekly_report',
    description: 'Summarize the deals of a week',
    arguments: [{ name: 'week', description: 'ISO week, e.g. 2026-W50', required: false }],
    roles: ['acme_crm:read'],
  })
  context.promptHandlers.set('acme_crm_weekly_report', async (args) => ({
    messages: [{ role: 'user', content: { type: 'text', text: `Use acme_crm_deals_list and summarize the deals of ${args.week ?? 'last week'}.` } }],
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

Create a key in the running app (as an admin: Settings → Agents) with the permissions you want to test, then:

```bash
KEY=mcp_sk_...
URL=$APP_URL/api/mcp   # APP_URL = the URL `dashnex dev` prints, or the deployed app

curl -s $URL -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | jq '.result.tools[].name'

curl -s $URL -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"acme_crm_deals_list","arguments":{"stage":"won"}}}'
```

Also call `tools/list` without the header with a non-admin user's key, and with a key that has only your read permission, to prove the gating. In unit tests, build a context `{ user, tools: [], toolHandlers: new Map() }`, call the listener, assert which names were registered, then call `toolHandlers.get(name)!(args)` with services mocked.

## Checklist

- [ ] Listener registered in `server.ts` for `mcp.tools_get` (string event name, no hard dependency on `@dashnex/mcp`).
- [ ] Every tool name is `<namespace>_<address>_...`, snake_case, unique, at most 64 characters.
- [ ] Registration is gated by role; user tools scoped to the caller; nothing sensitive is public.
- [ ] Every tool, resource and prompt has `roles`, declared in `dashnex.json`; nothing that changes data sits under a read role.
- [ ] `inputSchema` matches the handler's Zod schema, best made from it with `defineTool`.
- [ ] Handlers: Zod-parse args, call services, catch every error; failures set `isError: true` and never show an internal message.
- [ ] Tools that send something or cost money have a rate limit.
- [ ] Listener does no work for users who get no tools; no DB queries for admin registration.
- [ ] Descriptions explain side effects and where ids come from; lists are paginated.
- [ ] README lists the tools and who can use them (see the module README guide).

Related: [external-api.md](external-api.md) (same records for non-AI integrations), [auth.md](auth.md) (roles, `hasRole`), [events.md](events.md) (listeners), [style-guide.md](style-guide.md) § MCP Tools.
