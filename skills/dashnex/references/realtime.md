# Realtime (WebSockets)

Typed WebSocket pub/sub between server code and browsers: `getRealtime().publish()` on the server, `getRealtime().connect()` in the browser, `realtime.*` events on both sides. Read before building live notifications, chat, progress bars or any push-to-browser feature.

## Contents

- [Model](#model)
- [Server: publish](#server-publish)
- [Browser: connect and listen](#browser-connect-and-listen)
- [Browser → server messages](#browser--server-messages)
- [HTTP, External API and MCP emit](#http-external-api-and-mcp-emit)
- [Binary messages](#binary-messages)
- [Security rules](#security-rules)
- [Recipes](#recipes)
- [Reference](#reference)

## Model

- Transport: one Durable Object class `RealtimeHub` (binding declared by `@dashnex/core`; nothing to configure), one instance per **room**. Delivery is **ephemeral** — only currently connected sockets receive a message; nothing is stored or replayed.
- Environments are isolated: outside live the class is deployed as `RealtimeHub_<env>` (e.g. `RealtimeHub_qa`, since `@dashnex/core` 1.13.1), so a QA app and a live app with the same address never share rooms. Code is unchanged — always go through `getRealtime()`; see [bindings.md](bindings.md#object-and-agent-durable-objects).
- **Room** = any non-empty string ≤ 256 chars without `/`, `?`, `#` or whitespace (`isValidRoom()` / `assertValidRoom()` from `@dashnex/core`). No naming scheme is imposed: `user:<id>`, `chat:<id>`, `crm:import:<jobId>`.
- **`user:<id>` rooms are special**: a browser can connect only to its own user room. Every signed-in tab joins `user:<currentUserId>` automatically via `<RealtimeConnector />` (mounted by `<RenderScripts />` in the app layout).
- **Every connection is authenticated.** Signed-out tabs hold no socket. The bearer travels in `Sec-WebSocket-Protocol` as `dashnex.auth.token.<token>`, never in the URL.
- **One typed stream per room**, no event names. Carry several shapes with a discriminated union (`kind`).
- Strings/objects/arrays → JSON text frames; `ArrayBuffer` / typed arrays / `Blob` → binary frames.

## Server: publish

```ts
import { getRealtime } from '@dashnex/core'
import type { CrmNotification } from '../messages/notifications.js'

const result = await getRealtime().publish<CrmNotification>(`user:${owner.id}`, {
  kind: 'contact.assigned',
  contactId: contact.id,
  name: contact.name,
})
if (!result.ok) console.error('realtime publish failed', result.reason, result.message)
```

```ts
publish<T = unknown>(room: string, message: T): Promise<RealtimePublishResult>

type RealtimePublishResult =
  | { ok: true }
  | { ok: false; reason: 'binding-missing' | 'invalid-payload' | 'forbidden' | 'error'; message?: string }
```

- **Never throws.** An invalid room → `invalid-payload`; realtime not wired → `binding-missing`. Treat realtime as best-effort: the DB write is the source of truth, the push is a hint.
- `publish` has **no ACL** — any server code can publish to any room. Authorization belongs in your route/service before you publish.
- "Notify everyone": there is no global room. Enumerate the target users and publish to each `user:<id>`.
- Publishing is cheap but not free; batch progress updates (e.g. every 25 rows), not every row.
- From a listener or after the response: `waitUntil(getRealtime().publish(...))` if the caller must not wait.

## Browser: connect and listen

```tsx
'use client'
import { useEffect, useState } from 'react'
import { getRealtime } from '@dashnex/core/client'
import type { ImportProgress } from '../messages/imports.js'

export function ImportProgressBar({ jobId }: { jobId: string }) {
  const [progress, setProgress] = useState<ImportProgress | null>(null)

  useEffect(() => {
    const conn = getRealtime().connect<ImportProgress>() // no argument = user:<currentUserId>
    const sub = conn.onMessage((msg) => {
      if (msg.kind === 'import.progress' && msg.jobId === jobId) setProgress(msg)
    })
    return () => { sub.close(); conn.close() }
  }, [jobId])

  return progress ? <Progress value={progress.pct} /> : null
}
```

`RealtimeConnection<T>` (from `connect<T>(room?)`):

| Member | Description |
|---|---|
| `room` | Room name |
| `onMessage(handler)` | Subscribe; returns `{ close() }` |
| `onStatusChange(handler)` | Fires immediately with the current status, then on change: `'connected' \| 'connecting' \| 'disconnected' \| 'unauthenticated'` |
| `getStatus()` | Current status |
| `send(message)` | Send to the server (see below) |
| `reconnect()` | Force a reconnect; subscriptions survive |
| `close()` | Release this handle |

- Handles to the same room share one socket (ref-counted). Always call **both** `sub.close()` and `conn.close()` in the effect cleanup, or the socket leaks.
- `connect()` with no room needs a signed-in user (set by `<RealtimeConnector />`).
- Reconnects automatically with exponential backoff (max 30 s). `4401` refreshes the token and reconnects; `4403` stops.
- `getRealtime(options?)` on the client accepts `{ endpoint?, getAuthToken?, refreshAuthToken? }`; the defaults (`/api/realtime/connect`, token from the auth session) are right for modules — don't pass options.

### Declarative listeners (no component needed)

`<RealtimeConnector />` emits two **client** events your module can listen to from `src/client.ts`:

```ts
// src/listeners/realtime.message.ts — every message on the user's own room
import type { RealtimeClientMessageContext } from '@dashnex/types'
import { toast } from '@dashnex/ui/client'

export async function onRealtimeMessage(ctx: RealtimeClientMessageContext) {
  const msg = ctx.message as { kind?: string; name?: string }
  if (msg?.kind === 'contact.assigned') toast(`Assigned to you: ${msg.name}`)
}

// src/client.ts
listeners: [{ event: 'realtime.message', handler: onRealtimeMessage }]
```

- `realtime.ready` (`RealtimeReadyContext` from `@dashnex/system/client`: `{ room, user: { id } }`) fires when the user-room connection opens (first mount, sign-in, user change).
- `realtime.message` (client) carries `{ room, message }` for the **user room only**. For other rooms use `connect(room)`.
- The user room is shared by all modules: always check your own `kind` and ignore everything else.

## Browser → server messages

```ts
const conn = getRealtime().connect<ChatEvent>(`crm:chat:${chatId}`)
conn.send({ kind: 'typing', ts: Date.now() })
```

On the server every inbound frame fires the **server** event `realtime.message` with `RealtimeIncomingContext` `{ room, message: unknown, userId }`:

```ts
// src/listeners/realtime.message.ts (server)
import type { RealtimeIncomingContext } from '@dashnex/types'
import { getRealtime } from '@dashnex/core'
import { z } from 'zod'

const typingSchema = z.object({ kind: z.literal('typing'), ts: z.number() })

export async function onRealtimeMessage(ctx: RealtimeIncomingContext) {
  if (!ctx.room.startsWith('crm:chat:')) return               // not ours — every module sees every frame
  const parsed = typingSchema.safeParse(ctx.message)
  if (!parsed.success) return
  const chatId = ctx.room.slice('crm:chat:'.length)
  if (!(await canUserAccessChat(ctx.userId, chatId))) return // membership check
  await getRealtime().publish(ctx.room, { kind: 'typing', userId: ctx.userId, ts: parsed.data.ts })
}

// src/server.ts
listeners: [{ event: 'realtime.message', handler: onRealtimeMessage }]
```

- `ctx.message` is untrusted input: filter by room prefix, validate with Zod, check that `ctx.userId` may act in that room.
- Inbound limit: 100 frames/s per socket; above it the socket closes with `4429`.
- For anything that changes data, prefer a normal POST route (guards, validation, response) and publish from it; use socket `send` for ephemeral signals (typing, cursor, presence pings).

## HTTP, External API and MCP emit

Provided by `@dashnex/system`; the request body **is** the message (no envelope), the room is URL-encoded in the path.

| Path | Auth | Who may emit where |
|---|---|---|
| `POST /api/realtime/:room/emit` | signed-in user | admins → any room; others → only `user:<self>` |
| `POST /api/v1/realtime/:room/emit` | API key with role `realtime:write` | any room — see [external-api.md](external-api.md) |
| MCP tool `mcp_realtime_emit` `{ room, message }` | admin | any room — see [mcp.md](mcp.md) |

`Content-Type: application/octet-stream` sends a binary frame. Modules normally publish from server code instead.

## Binary messages

```ts
import { pack, unpack } from 'msgpackr' // any codec; both ends must agree

await getRealtime().publish<ArrayBuffer>(`crm:telemetry:${id}`, pack(reading).buffer as ArrayBuffer) // server

const conn = getRealtime().connect<ArrayBuffer>(`crm:telemetry:${id}`)                               // browser
conn.onMessage((buf) => render(unpack(new Uint8Array(buf))))
```

- Inbound binary arrives as `ArrayBuffer` (client and server `realtime.message`); check `message instanceof ArrayBuffer`.
- Use binary only for large payloads or binary codecs; small structured data is simpler as JSON.
- Per-message size is limited. For files/media, store them ([bindings.md](bindings.md#storage)) and publish a reference.

## Security rules

1. **Any signed-in user can connect to any non-`user:` room.** The realtime layer checks only that the bearer is valid. Never publish private data to a guessable shared room.
2. Personal or sensitive data → publish to `user:<id>` rooms only (enforced same-user).
3. Shared rooms: use unguessable IDs (`createId()` from `@paralleldrive/cuid2`) and gate the page that opens the room with the same membership check you use on the server.
4. Publish **only what the recipient may see** — the minimal payload (IDs, display fields), never full records, tokens, emails of other users, or internal errors. The client can always refetch through an authorized route.
5. Treat every inbound `realtime.message` as untrusted (filter, validate, authorize).
6. Prefix your rooms and message `kind`s with your module address (`crm:…`, `crm.contact.assigned`) to avoid collisions with other modules.

## Recipes

**Shared message types.** Put them in `src/messages/*.ts` with **no imports** from `@dashnex/core` or other server code; import from both server and `'use client'` files. A client file that imports a type from a server file can drag the server module graph (including the Durable Object) into the browser bundle in dev.

**Notify a user of a server event** — publish to `user:<id>` from a server listener; show it from a client `realtime.message` listener (see above).

**Live list refresh** — publish `{ kind: 'crm.contacts.changed' }` (no data) and let the page refetch through its normal API.

**Job progress** — the job (queue consumer or service) publishes `{ kind, jobId, pct, done? }` to the starting user's room every N items; the component filters by `jobId`.

## Reference

| Event | Side | Context |
|---|---|---|
| `realtime.ready` | client | `RealtimeReadyContext` `{ room, user: { id } }` |
| `realtime.message` | client | `RealtimeClientMessageContext` `{ room, message }` (user room only) |
| `realtime.message` | server | `RealtimeIncomingContext` `{ room, message, userId }` |

| Close code | Meaning | Client behaviour |
|---|---|---|
| `1000` | normal / sign-out | no reconnect |
| `1001` | server going away (deploy) | reconnect |
| `4401` | token expired | refresh token, reconnect |
| `4403` | forbidden (other user's room) | stop |
| `4429` | > 100 inbound frames/s | reconnect with delay |

Exports: server `@dashnex/core` → `getRealtime`, `Realtime`, `isValidRoom`, `assertValidRoom`, `RealtimeCloseCode`; client `@dashnex/core/client` → `getRealtime`, `RealtimeClient`, `RealtimeCloseCode`; `@dashnex/system/client` → `RealtimeConnector`, `RealtimeReadyContext`; `@dashnex/system` → `publishToRoom(room, message)` (throws `HttpError` instead of returning a result); types in `@dashnex/types` (`RealtimeRoom`, `RealtimeStatus`, `RealtimeConnection`, `RealtimePublishResult`, `RealtimeIncomingContext`, `RealtimeClientMessageContext`, `RealtimeClientOptions`).
