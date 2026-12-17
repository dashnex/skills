# Schedules (Cron)

Periodic jobs: module schedules (declared in the module's `dashnex.json`, handled by `scheduled` in `./worker`) and app-level cron (declared in the app's root `dashnex.json` with a handler file). Read before adding any recurring task.

## Contents

- [How schedules run](#how-schedules-run)
- [Module schedules](#module-schedules)
- [App-level cron](#app-level-cron)
- [Cron syntax](#cron-syntax)
- [Writing a good scheduled job](#writing-a-good-scheduled-job)
- [Local testing](#local-testing)
- [Deploy](#deploy)
- [Checklist](#checklist)

## How schedules run

1. Every module and the app list cron expressions under `schedules` in their `dashnex.json`.
2. `dashnex bindings --json` merges them into one de-duplicated `schedules` array; the platform registers one trigger per distinct expression for the app.
3. When a trigger fires, the generated `src/dashnex/worker.ts` (from `dashnex build`) compares `event.cron` **by exact string** with each module's expressions and calls the matching modules' `scheduled(event, env, ctx)` plus matching app handlers, all in parallel (`Promise.all`).
4. The worker context is initialised before dispatch: `getDatabase()`, `getBinding()`, `getEvents()`, `getMailer()`, `getOption()` and `waitUntil()` work normally. There is **no user and no request** — don't call `getUser()`. `getTranslations('<ns>')` from `@dashnex/core` works here (since 1.15.0) and uses the app's default language; for emails or notices to a person pass `locale: await resolveUserLocale({ user })` (or `{ email }`) from `@dashnex/auth` — see [localization.md](localization.md#which-language-for-texts-with-no-visitor).

All expressions are evaluated in **UTC**.

## Module schedules

### 1. Declare the expressions

```json
{
  "schedules": ["*/5 * * * *", "0 3 * * *"]
}
```

Modules use **plain strings only**. (The object form below is for the app; in a module it breaks dispatch.)

### 2. Export `scheduled` from `src/worker.ts`

```ts
// src/worker.ts
import { debug } from '@dashnex/core'
import { syncDueContacts, purgeExpiredExports } from './services/maintenance.service'

export default {} // keep a default export; add `queue` here if the module also consumes a queue

export async function scheduled(event: ScheduledController, _env: Cloudflare.Env, _ctx: ExecutionContext) {
  debug(`CRM cron: ${event.cron}`)

  if (event.cron === '*/5 * * * *') {
    await syncDueContacts()
  }

  if (event.cron === '0 3 * * *') {
    await purgeExpiredExports()
  }
}
```

- `scheduled` is a **named** export (queue consumers are on the default export — see [queues.md](queues.md)).
- Branch on `event.cron`, comparing against the **exact** strings from your `dashnex.json`. A module is called for every expression it declared, and only for those.
- If two modules declare the same expression, both run on that trigger. Reuse common expressions (`* * * * *`, `*/5 * * * *`, `0 * * * *`, `0 3 * * *`) — identical strings share one platform trigger. Keep the number of distinct expressions small.
- No need to call `setWorkerContext` — the generated worker does it (older platform modules still do; it's harmless).

### 3. Build setup

Same as queues: add `worker: resolve(import.meta.dirname, 'src/worker.ts')` to the Vite `lib.entry` and `"./worker": { "types": "./dist/worker.d.ts", "default": "./dist/worker.js" }` to `package.json` `exports`. Details: [queues.md](queues.md#build-setup-for-the-worker-entry). Linked modules resolve `./worker` to `src/worker.ts` in `dashnex dev`.

### Platform examples

| Module | Expressions | Does |
|---|---|---|
| `@dashnex/emails` | `* * * * *`, `0 3 * * *` | enqueues due broadcasts and automations every minute; nightly cleanup |
| `@dashnex/contacts` | `*/5 * * * *` | cleans expired rate-limit rows |
| `@dashnex/auth` | `0 * * * *` | hourly maintenance |

## App-level cron

The app's generated `src/dashnex/worker.ts` must never be edited, so the app declares cron in its **root** `dashnex.json` with the **object form** `{ cron, handler }`:

```json
{
  "schedules": [
    { "cron": "0 * * * *", "handler": "../modules/billing/cron/hourly.js" },
    { "cron": "*/5 * * * *", "handler": "../modules/payments/cron/auto-charge.js" }
  ]
}
```

```ts
// src/modules/billing/cron/hourly.ts
export async function scheduled(event: ScheduledController, env: Cloudflare.Env, ctx: ExecutionContext) {
  // event.cron === '0 * * * *'
}
```

- `handler` is used verbatim as a dynamic `import()` inside `src/dashnex/worker.ts`, so it is **relative to `src/dashnex/`** and uses the `.js` name of your `.ts` file: `../modules/billing/cron/hourly.js` → `src/modules/billing/cron/hourly.ts`.
- The handler file must export a function named `scheduled`; its arguments are optional (`export async function scheduled() {}` is valid).
- Several entries may share one expression; each handler runs.
- Run `dashnex build` after editing, then check the generated dispatch block in `src/dashnex/worker.ts`:

```ts
if (event.cron === '0 * * * *') {
  const { scheduled: localScheduled } = await import('../modules/billing/cron/hourly.js');
  if (localScheduled) crons.push(localScheduled(event, env, ctx));
}
```

Plain strings in the app's `dashnex.json` are allowed too, but nothing in the app handles them (the app has no `./worker` export) — always use the object form in the app.

## Cron syntax

Standard 5 fields — minute, hour, day of month, month, day of week — in UTC.

| Expression | Runs |
|---|---|
| `* * * * *` | every minute |
| `*/5 * * * *` | every 5 minutes |
| `0 * * * *` | at the top of every hour |
| `0 0 * * *` | daily at 00:00 UTC |
| `0 3 * * *` | daily at 03:00 UTC |
| `0 3 * * 1` | Mondays at 03:00 UTC |
| `0 0 1 * *` | first day of each month, 00:00 UTC |

Translate "9 am New York" style requirements to UTC yourself, or run hourly and check each business's local time in code.

## Writing a good scheduled job

- **Keep the handler short.** A cron invocation has a limited run time. Select the due work, then fan it out to a [queue](queues.md) instead of processing thousands of rows inline. `@dashnex/emails` does exactly this: the minute cron only enqueues due broadcasts.
- **Be idempotent and overlap-safe.** A run may be retried, and a slow run may overlap the next one. Select work by state (`status = 'scheduled' AND sendAt <= now`) and flip the state in the same step you claim it (conditional `UPDATE … WHERE status = 'scheduled'`).
- **Process in bounded pages** (`LIMIT 100`) so one run never loads the whole table.
- **Isolate failures per item.** Wrap each item in `try/catch`, record the error on the item, continue with the rest.
- **Log with `debug()`** (printed when `DEBUG` is set) and `console.error` for failures; view them with `dashnex app tail` (`--debug` enables `DEBUG` on the worker).
- **Logic in services, not in `worker.ts`.** The handler only routes `event.cron` to service functions, which you unit-test directly.
- `waitUntil()` works in `scheduled`; prefer awaiting the work, since the handler already runs in the background.

## Local testing

Start the dev server, then trigger a cron run by URL (Miniflare's scheduled endpoint, proxied by the dev server):

```bash
dashnex dev                       # prints the local URL (default port: PORT or 3000)
curl "http://localhost:3000/cdn-cgi/local/scheduled?cron=*/5+*+*+*+*"
curl "http://localhost:3000/cdn-cgi/local/scheduled?cron=0+3+*+*+*"
```

- Pass the exact expression (URL-encoded; `+` for spaces). Dispatch matches strings, so `?cron=*/5 * * * *` must equal the declared expression character for character.
- The legacy path `/cdn-cgi/handler/scheduled?cron=…` still works. Old docs using `wrangler dev --test-scheduled` and `/__scheduled` on port 8787 do not apply to `dashnex dev`.
- Run `dashnex build` after changing schedules so the generated worker knows the new expressions.
- Unit tests: import `scheduled` from `src/worker.ts` and call it with `{ cron: '0 3 * * *' } as ScheduledController`, mocking the services.

## Deploy

- `dashnex app push` + `dashnex app deploy` register the merged schedules for the app; module schedules start firing once the app that installed the module is deployed.
- After deploying a **new** expression, confirm it fires: run `dashnex app tail` and wait for the next trigger (or watch for the job's side effect).
- App-level object-form entries appear in `dashnex bindings --json` as `{ "cron", "handler" }` objects. Earlier platform versions registered only plain-string expressions in production; if an app-level cron runs locally but not after deploy, check that its expression is active and report it.

## Checklist

- [ ] Module: plain-string expressions in `dashnex.json`; named `export async function scheduled` in `src/worker.ts`; `./worker` exported and built
- [ ] App: object form `{ cron, handler }` with `handler` relative to `src/dashnex/`, `.js` extension, file exports `scheduled`
- [ ] Handler branches on exact `event.cron` strings
- [ ] Heavy work fanned out to a queue; per-item errors isolated; idempotent state transitions
- [ ] Tested locally via `/cdn-cgi/local/scheduled?cron=…`
