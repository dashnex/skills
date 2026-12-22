# Queues

Background processing with message queues: declare a `QUEUE` binding, send messages from server code, consume them in the module's `./worker` entry (or an app-level handler). Read when work is too long, too large or too failure-prone to finish inside a request.

## Contents

- [When to use a queue](#when-to-use-a-queue)
- [1. Declare the queue](#1-declare-the-queue)
- [2. Send messages](#2-send-messages)
- [3. Consume messages in a module](#3-consume-messages-in-a-module)
- [Build setup for the worker entry](#build-setup-for-the-worker-entry)
- [App-level queues](#app-level-queues)
- [Retries and failure handling](#retries-and-failure-handling)
- [Local development and testing](#local-development-and-testing)
- [Checklist](#checklist)

## When to use a queue

| Need | Use |
|---|---|
| Short follow-up work after the response (log, notify, analytics), < ~30 s, no retry needed | `waitUntil(promise)` from `@dashnex/core` (since 1.11.0) — see [best-practices.md](best-practices.md) |
| Long, heavy or fan-out work (send 10k emails, sync an external API, process an import) | Queue |
| Work that must be retried on failure | Queue |
| Periodic work | [schedules.md](schedules.md) (often: the cron handler enqueues jobs) |

## 1. Declare the queue

In the module's `dashnex.json`:

```json
{
  "bindings": {
    "ACME_CRM_SYNC_QUEUE": { "type": "QUEUE", "description": "Contact sync jobs" }
  }
}
```

- Prefix the name with your module address; binding names are global (see [bindings.md](bindings.md#declaring-bindings)).
- The platform creates one queue per binding per application. Each queue delivers only to the module that declared it.

## 2. Send messages

```ts
// src/services/sync-queue.service.ts
import { getBinding } from '@dashnex/core'

export interface SyncJob {
  kind: 'contact.sync'
  contactId: string
}

export async function enqueueSync(jobs: SyncJob[]): Promise<void> {
  if (jobs.length === 0) return
  const queue = (await getBinding('ACME_CRM_SYNC_QUEUE')) as Queue<SyncJob>
  for (let i = 0; i < jobs.length; i += 100) {
    await queue.sendBatch(jobs.slice(i, i + 100).map((body) => ({ body })))
  }
}

export async function enqueueOne(job: SyncJob): Promise<void> {
  const queue = (await getBinding('ACME_CRM_SYNC_QUEUE')) as Queue<SyncJob>
  await queue.send(job)
}
```

- `getBinding` is async; call it where you send, don't cache it across requests.
- Message bodies must be structured-cloneable plain data. Send **IDs and small payloads**, not whole records or files — load the current state in the consumer. Put large data in storage and send its key.
- Keep `sendBatch` slices at ≤ 100 messages (the platform's per-call limit; `@dashnex/emails` uses the same slicing).
- Give every job a `kind` discriminant so one queue can carry several job types.
- Queue bindings always use the app's own queue (or a local queue in `dashnex dev`) and never go through the DashNex gateway (since `@dashnex/core` 1.11.1).

## 3. Consume messages in a module

Create `src/worker.ts`. The consumer is the `queue` method of the **default export**:

```ts
// src/worker.ts
import { debug } from '@dashnex/core'
import { handleSyncJob } from './services/sync.service'
import type { SyncJob } from './services/sync-queue.service'

const MAX_ATTEMPTS = 3

export default {
  async queue(batch: MessageBatch<SyncJob>, _env: Cloudflare.Env, _ctx: ExecutionContext) {
    await Promise.all(
      batch.messages.map(async (msg) => {
        try {
          await handleSyncJob(msg.body)
          msg.ack()
        } catch (error) {
          console.error(`Sync job ${msg.id} failed (attempt ${msg.attempts}):`, error)
          if (msg.attempts >= MAX_ATTEMPTS) {
            await markSyncFailed(msg.body) // settle state yourself; the message is about to be dropped
            msg.ack()
          } else {
            msg.retry()
          }
        }
      }),
    )
    debug(`Processed ${batch.messages.length} sync job(s)`)
  },
}
```

How it is wired: `dashnex build` generates `src/dashnex/worker.ts`, whose `queue()` handler loads `<your-package>/worker` and calls `default.queue(batch, env, ctx)` for batches from your queue. The worker context is initialised first, so `getDatabase()`, `getBinding()`, `getEvents()`, `getMailer()` and `waitUntil()` all work inside the consumer. There is no request or user: `getTranslations('<ns>')` from `@dashnex/core` (since 1.15.0) translates into the app's default language, so for texts sent to a person pass their language — carry it in the message or look it up with `resolveUserLocale({ email })` from `@dashnex/auth` ([localization.md](localization.md#server-code-outside-a-page)).

Rules:

- Ack or retry **each message** explicitly (`msg.ack()`, `msg.retry()`). Throwing from `queue()` retries the whole batch, including messages that already succeeded.
- Make handlers **idempotent** — a message can be delivered more than once. Check current state before acting (e.g. skip if already synced) and use conditional updates for counters.
- Keep the consumer thin: parse/validate the body, call a service. Business logic lives in `services/`.
- Validate `msg.body` (e.g. with Zod) when the producer is not your own code.
- One `worker.ts` holds the consumer, the `scheduled` handler ([schedules.md](schedules.md)) and any Durable Object classes ([bindings.md](bindings.md#object-and-agent-durable-objects)).
- Queue names include the application ID and environment, so QA and live apps never share a queue; code only ever uses the binding name.

## Build setup for the worker entry

The module template ships only `server`, `client` and `pages/index` entries. A module with a queue consumer, a schedule or a Durable Object must also build and export `./worker`:

`vite.config.ts` — add the entry:

```ts
build: {
  lib: {
    entry: {
      server: resolve(import.meta.dirname, 'src/server.ts'),
      client: resolve(import.meta.dirname, 'src/client.ts'),
      'pages/index': resolve(import.meta.dirname, 'src/pages/index.tsx'),
      worker: resolve(import.meta.dirname, 'src/worker.ts'),
    },
    formats: ['es'],
  },
  // ...
}
```

`package.json` — add the export:

```json
{
  "exports": {
    ".": { "types": "./dist/server.d.ts", "default": "./dist/server.js" },
    "./client": { "types": "./dist/client.d.ts", "default": "./dist/client.js" },
    "./worker": { "types": "./dist/worker.d.ts", "default": "./dist/worker.js" }
  }
}
```

- Linked modules (`link:packages/<address>`) in `dashnex dev` resolve `./worker` to `src/worker.ts` automatically; the export is still required for the published package.
- Add `@cloudflare/workers-types` to `devDependencies` for `MessageBatch`, `Queue`, `ExecutionContext`.
- Keep `worker.ts` server-only: no React, no `/client` imports.

## App-level queues

The app's generated `src/dashnex/worker.ts` must not be edited, so the app registers its own consumer through a `handler` path on the binding in the **app's root** `dashnex.json`:

```json
{
  "bindings": {
    "APP_IMPORT_QUEUE": {
      "type": "QUEUE",
      "description": "CSV import jobs",
      "handler": "../modules/imports/queue.js"
    }
  }
}
```

```ts
// src/modules/imports/queue.ts — named export `queue`
export async function queue(batch: MessageBatch<ImportJob>, env: Cloudflare.Env, ctx: ExecutionContext) {
  for (const msg of batch.messages) {
    await processImport(msg.body)
    msg.ack()
  }
}
```

- `handler` is used verbatim as a dynamic `import()` specifier inside `src/dashnex/worker.ts`, so it is **relative to `src/dashnex/`** and points at the `.js` name of your `.ts` file (`../modules/imports/queue.js` → `src/modules/imports/queue.ts`).
- Module consumers use `export default { queue }`; app handlers use a **named** `export async function queue`.
- Re-run `dashnex build` after changing it.

## Retries and failure handling

- A batch whose queue has no registered consumer is **retried, not silently acknowledged** (since `@dashnex/core` 1.11.1). If messages pile up, check that `./worker` is exported and `dashnex build` was run.
- Delivery attempts are limited by the platform; after the last failed attempt the message is dropped. Use `msg.attempts` to detect the final attempt and record the failure (status column, error code) so nothing stays stuck "in progress".
- Log failures with `console.error` including the message id and attempt — they show up in `dashnex app tail`.
- Do not `await` long chains of external calls per message without timeouts; one slow message holds the whole batch.

## Local development and testing

- In `dashnex dev`, `getBinding('X')` returns a local queue; the consumer runs in the same local worker. Queue wiring comes from the app's `wrangler.jsonc`, which is generated by the platform and written by `dashnex app pull` — never edit it. If a newly declared queue does not exist locally, push and deploy the app, then `dashnex app pull` to refresh it.
- Unit-test the job handler (`handleSyncJob`) directly with Vitest, and the consumer by calling `worker.default.queue()` with a fake batch:

```ts
import { vi, it, expect } from 'vitest'
import worker from '../src/worker'

vi.mock('../src/services/sync.service', () => ({ handleSyncJob: vi.fn() }))

it('acks a processed message', async () => {
  const msg = { id: '1', attempts: 1, body: { kind: 'contact.sync', contactId: 'c1' }, ack: vi.fn(), retry: vi.fn() }
  await worker.queue({ messages: [msg] } as any, {} as any, {} as any)
  expect(msg.ack).toHaveBeenCalled()
})
```

## Checklist

- [ ] `QUEUE` binding declared in `dashnex.json`, name prefixed with the module address, with a description
- [ ] `src/worker.ts` default-exports `{ queue }`; `./worker` in `package.json` `exports` and in the Vite `lib.entry`
- [ ] Producer sends IDs/small payloads, batches ≤ 100
- [ ] Every message is acked or retried; handler is idempotent; final attempt is settled
- [ ] `peerDependencies` declare `"@dashnex/core": "^1.11.1"` or higher (reliable queue routing)
