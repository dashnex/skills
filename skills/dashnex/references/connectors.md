# Connectors

Read this when a module needs a DashNex-provided service binding (AI, RAG, Browser, Emails or another DashNex service), when connector calls fail locally or on a self-hosted app, or when deciding how a module should reach a third-party API.

## Contents

- What a connector is
- Connector binding types
- Declaring and using a connector binding
- Where calls go: hosted, local dev, self-hosted
- Rules for connector calls
- Errors
- Third-party APIs without a connector
- Checklist

## What a connector is

A connector is a Cloudflare Worker run by DashNex that sits between a web app and an outside service. The module talks to it through a binding; the connector:

- holds the third-party credentials, so the module and the business never see them;
- knows the calling business and app (set by the platform as binding props), and scopes data and limits to them;
- meters and bills usage to the business, and can refuse calls (for example when AI is disabled for that business).

Connectors are built and operated by DashNex. A marketplace module uses the ones the platform offers; it does not ship its own connector worker.

## Connector binding types

| `type` in `dashnex.json` | Service | Read |
|--------------------------|---------|------|
| `AI` | Workers AI models and third-party LLMs through DashNex's AI gateway | [ai.md](ai.md) |
| `RAG` | Per-app document store with semantic search and AI answers | [ai.md](ai.md) |
| `BROWSER` | Headless browser: page HTML, screenshots, PDFs | [browser.md](browser.md) |
| `EMAILS` | Email sending, declared by the platform for the core mailer | Send mail through `@dashnex/emails` / the core mailer, not your own `EMAILS` binding; see [bindings.md](bindings.md) |
| `SERVICE` | Other DashNex services exposed to apps | Only names DashNex documents for modules |

These five are `CONNECTOR_BINDING_TYPES` in `@dashnex/core`. `DB`, `STORAGE`, `QUEUE`, `KV`, `OBJECT`, `AGENT` and `WORKER` are not connectors: they are the app's own resources ([bindings.md](bindings.md), [queues.md](queues.md), [ai.md](ai.md) for `AGENT`).

## Declaring and using a connector binding

```json
// module dashnex.json
{
  "bindings": {
    "ACME_AI": { "type": "AI", "description": "Drafts booking replies for Acme Bookings" },
    "ACME_BROWSER": { "type": "BROWSER", "description": "Reads the business's public pages to import services" }
  }
}
```

- Name it `<MODULE>_<TYPE>` in upper snake case. Binding names are global across the app and all its modules; since `@dashnex/core` 1.9.0, `dashnex build` fails when two sources declare the same name.
- `description` says what the module uses it for; owners and reviewers see it (`dashnex bindings` lists all of them).
- `dashnex build` turns each connector binding into a service binding in the generated wrangler config and registers the names with `registerConnectorBindings([...])` in `src/dashnex/worker.ts`. Run `dashnex build` after adding one.

```ts
import { getBinding, HttpError } from '@dashnex/core'

export async function draftReply(prompt: string): Promise<string> {
  const ai = await getBinding('ACME_AI')
  if (!ai) throw new HttpError('AI is not available in this app', 503)

  const result = await ai.run('@cf/meta/llama-3.1-8b-instruct', { prompt })

  return result.response
}
```

The binding is an RPC stub: call the connector's methods directly (`ai.run`, `rag.search`, `browser.content`). Calls are async and must be awaited.

## Where calls go: hosted, local dev, self-hosted

| App runs on | `getBinding(name)` returns | Notes |
|-------------|----------------------------|-------|
| DashNex hosting | The real service binding from `env` | Nothing to set up |
| `dashnex dev` on your machine | A stub that routes through the DashNex connector gateway | Needs `dashnex login` and `dashnex app pull` in the app folder (CLI 0.9.0+, core 1.9.0+). Calls hit the **real** connectors and are **billed** to the business |
| Self-hosted (`dashnex app deploy` to your own Cloudflare account) | Gateway stub, or the app's own binding if it has one with that name | Set up by `dashnex app deploy`; nothing manual |

- The gateway is enabled only by `DASHNEX_TOKEN_URL` (set by `dashnex dev`) or `DASHNEX_APP_KEY` (set by `dashnex app deploy`). Never set them by hand; `dashnex secrets set` refuses them.
- If DashNex sign-in is unavailable, `dashnex dev` starts without connector calls and prints why; `getBinding` then returns the unusable local service binding, and calls fail.
- Callbacks always go to the DashNex-deployed app, not to your local or self-hosted one: queue consumers, payment webhooks and inbound email.
- Some connector methods may be disabled for local development; calling one fails with `METHOD_NOT_ALLOWED`.

There is no need to clone connector repositories or edit `wrangler.jsonc` for local development; older instructions that did so are obsolete.

## Rules for connector calls

- **Always `getBinding(name)` from `@dashnex/core`.** Never `env.X`, `this.env.X` in agents/Durable Objects, or `import { env } from 'cloudflare:workers'`: they bypass the gateway and break outside DashNex hosting.
- **Get the binding per request; don't cache it** in module scope or a service singleton. Each `getBinding` call returns a new object whose connection belongs to the request that first used it.
- **Await every call and fully read every returned `Response` or stream** (`await res.arrayBuffer()`, `.text()`, or pipe the body into your response). An unread body or forgotten promise keeps the gateway session and the request open; core logs a warning after 10 s.
- **Send plain data.** Arguments and results must be JSON-like values, `Date`, typed arrays/`ArrayBuffer`, `Blob`, `Request`, `Response`, `Headers`, `URL` or streams. `Map`, `Set`, `RegExp`, class instances and `Object.create(null)` objects fail with "Cannot serialize value"; convert them (`Object.fromEntries(map)`, `[...set]`).
- **Check for a missing binding** (`if (!binding)`) and return a clear error; an app may not have the module's connector configured yet.
- **Connector calls cost the business money.** Call them from owner actions, schedules or queues with limits, not on every page view; cache results in your own tables where possible; rate-limit visitor-triggered calls ([abuse-protection.md](abuse-protection.md)).
- Calls can take seconds; move bulk work (crawls, embeddings, batch generations) to [queues.md](queues.md) and keep request handlers short.

## Errors

Errors raised by the gateway are `GatewayError`s with a `code`. Test them with `isGatewayError` from `@dashnex/core` (since 1.9.0):

```ts
import { getBinding, isGatewayError, HttpError } from '@dashnex/core'

try {
  return await (await getBinding('ACME_BROWSER')).content(url)
} catch (error) {
  if (isGatewayError(error, 'RATE_LIMITED')) throw new HttpError('Too many requests, try again shortly', 429)
  if (isGatewayError(error, 'GATEWAY_UNAVAILABLE')) throw new HttpError('Service temporarily unavailable', 503)
  throw error
}
```

| Code | Meaning |
|------|---------|
| `UNAUTHENTICATED`, `NO_APP_CLAIM`, `APP_MISMATCH`, `KEY_REVOKED`, `MEMBER_INACTIVE`, `FORBIDDEN_ROLE` | The local/self-hosted app's DashNex credential is missing, wrong or no longer allowed. Locally: `dashnex login`, `dashnex app pull` |
| `UNKNOWN_BINDING`, `UNKNOWN_SERVICE` | The gateway doesn't know this binding/service for the app |
| `METHOD_NOT_ALLOWED` | That connector method isn't available through the gateway (or not in local dev) |
| `RATE_LIMITED` | Back off and retry later |
| `CONNECTOR_ERROR` | The connector itself threw; the original name/code is in `error.details` |
| `BAD_REQUEST` | Malformed call |
| `GATEWAY_UNAVAILABLE` | Gateway or its dependencies are down; fails closed |

On DashNex hosting the error is whatever the connector throws (a plain `Error` with a message), so handle both.

## Third-party APIs without a connector

When no connector exists for the service a module integrates (CRM, SMS, payment provider of the module's own choosing):

- Call it with `fetch` from a server-side service, never from the browser.
- Store the business's credentials as server-only options (`setOption(..., { serverOnly: true })`, see [bindings.md](bindings.md)) entered by the owner in the module's settings; never in code, `dashnex.json`, logs or client bundles.
- Send only the data the feature needs, to hosts the README names; the marketplace review checks egress and secrets.
- If many modules need the same service, ask DashNex for a shared connector instead of duplicating credentials handling.

## Checklist

- [ ] Binding declared in `dashnex.json` with a module-prefixed name and a real description.
- [ ] Code uses `getBinding(name)` per request; no `env.X`; no cached stubs.
- [ ] Every call awaited, every `Response` body read; only plain data sent.
- [ ] Missing binding and gateway errors handled with clear messages.
- [ ] Usage bounded (limits, caching, queues) because calls are billed.
- [ ] README says which connectors the module uses and why.
