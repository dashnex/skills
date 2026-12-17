# AI, RAG and agents

Read this when a module generates text or images with AI, answers questions from the business's documents (RAG), or runs a stateful AI agent. All AI goes through DashNex connector bindings; read [connectors.md](connectors.md) first for the rules every connector call follows.

## Contents

- AI binding
- Workers AI models with `run`
- Using the AI SDK
- Third-party LLMs through the AI gateway
- RAG binding
- Agents (AGENT bindings)
- Rules
- Checklist

## AI binding

```json
// module dashnex.json
{
  "bindings": {
    "ACME_AI": { "type": "AI", "description": "Writes booking confirmation texts" }
  }
}
```

The `AI` connector exposes two methods to apps (both available on DashNex hosting, in `dashnex dev` and on self-hosted apps):

| Method | Use for |
|--------|---------|
| `run(model, inputs, options?)` | Cloudflare Workers AI models (`@cf/...`) |
| `gateway(id).run(request, options?)` | Third-party providers (OpenAI, Anthropic, Grok, ...) via DashNex's AI gateway. `id` is ignored: DashNex uses one central gateway |

The connector attributes every call to the business and app for billing, and throws `AI is disabled for business <id>` when AI is turned off for that business. Handle that error and show the owner a clear message.

## Workers AI models with `run`

```ts
import { getBinding, HttpError } from '@dashnex/core'

export async function summarize(text: string): Promise<string> {
  const ai = await getBinding('ACME_AI')
  if (!ai) throw new HttpError('AI is not available in this app', 503)

  const result = await ai.run('@cf/meta/llama-3.1-8b-instruct', {
    messages: [
      { role: 'system', content: 'Summarize in two sentences.' },
      { role: 'user', content: text },
    ],
  })

  return result.response
}
```

- `inputs` and the result follow the Workers AI schema of the chosen model (`prompt` or `messages`; text models return `{ response }`).
- `{ stream: true }` in `inputs` returns a `ReadableStream` of server-sent events; return it as the body of a `Response` (`text/event-stream`) or read it to the end.

## Using the AI SDK

For typed generation, streaming and tool calling, wrap the binding with `workers-ai-provider` and use the `ai` package (add both to the module's `dependencies`):

```ts
import { getBinding } from '@dashnex/core'
import { createWorkersAI } from 'workers-ai-provider'
import { generateText, streamText } from 'ai'

export async function draft(prompt: string) {
  const ai = createWorkersAI({ binding: await getBinding('ACME_AI') })
  const { text } = await generateText({ model: ai('@cf/meta/llama-3.1-8b-instruct'), prompt })

  return { text }
}

export async function draftStream(request: Request): Promise<Response> {
  const { prompt } = draftSchema.parse(await request.json())
  const ai = createWorkersAI({ binding: await getBinding('ACME_AI') })
  const result = streamText({ model: ai('@cf/meta/llama-3.1-8b-instruct'), prompt })

  return result.toTextStreamResponse()   // route handlers may return a Response
}
```

Create the provider inside the request (not at module load) so the binding is fresh per request.

## Third-party LLMs through the AI gateway

`gateway(id).run(...)` takes an AI Gateway universal request and returns a `Response` from the provider:

```ts
import { getBinding } from '@dashnex/core'

export async function askClaude(system: string, question: string): Promise<string> {
  const ai = await getBinding('ACME_AI')

  const response: Response = await ai.gateway('default').run({
    provider: 'anthropic',
    endpoint: 'v1/messages',
    headers: { 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    query: {
      model: 'claude-sonnet-4-5',
      max_tokens: 1024,
      system,
      messages: [{ role: 'user', content: question }],
    },
  })

  if (!response.ok) {
    throw new Error(`AI request failed: ${response.status} ${await response.text()}`)
  }

  const body = await response.json() as { content: Array<{ type: string; text?: string }> }

  return body.content.filter((c) => c.type === 'text').map((c) => c.text).join('')
}
```

| Provider | `provider` | `endpoint` | `query` |
|----------|------------|------------|---------|
| OpenAI | `openai` | `chat/completions` | OpenAI chat body (`model`, `messages`, `max_completion_tokens`, `stream`) |
| Anthropic | `anthropic` | `v1/messages` | Anthropic Messages body; send `anthropic-version` header |
| xAI Grok | `grok` | `chat/completions` | OpenAI-compatible body |

- Write `endpoint` without a leading slash.
- No provider API key is needed or allowed in the module: the connector adds DashNex's credentials.
- With `stream: true` in `query` the `Response` body is the provider's SSE stream; parse it or pipe it to the client, and always consume it to the end.
- Let the owner pick the model in the module's settings when cost matters; store the choice as an option.

## RAG binding

A `RAG` binding is a per-module document store with semantic search. Files you `put` are indexed in the background; `search` returns matching chunks, `aiSearch` returns an AI answer grounded in them.

```json
{
  "bindings": {
    "ACME_RAG": { "type": "RAG", "description": "Help-center articles for Acme answers" }
  }
}
```

Storage is isolated per binding name, app and business: keys you pass are relative to that space and returned the same way, and search never sees other modules' or businesses' files.

| Method | Returns | Notes |
|--------|---------|-------|
| `put(key, data, options?)` | stored object info (`key`, `size`, ...) | `data`: string, `ArrayBuffer`, typed array, `Blob`, `ReadableStream`. `options` = R2 put options (`httpMetadata.contentType`, `customMetadata`). Queues the file for indexing |
| `get(key, options?)` | `{ body: ReadableStream, key, size, ... }` or `null` | Read `body` fully |
| `head(key)` | object info or `null` | Existence check |
| `list(options?)` | `{ objects: [{ key, size, ... }], truncated, cursor? }` | R2 list options (`prefix`, `limit`, `cursor`) |
| `delete(key \| key[])` | `void` | Removes files and their index entries |
| `all()` | rows `{ key, size, is_indexed, created_at, ... }` | Indexing status of every file |
| `search(params)` | `{ data: [{ filename, score, content, attributes }], ... }` | AutoRAG search request (`query`, `filters`, `max_num_results`, `rewrite_query`, `ranking_options`) |
| `aiSearch(params)` | `{ response, data }` | Same params; `response` is the generated answer |

```ts
import { getBinding } from '@dashnex/core'

export async function indexArticle(article: { id: string; title: string; body: string }) {
  const rag = await getBinding('ACME_RAG')

  await rag.put(`articles/${article.id}.md`, `# ${article.title}\n\n${article.body}`, {
    httpMetadata: { contentType: 'text/markdown' },
  })
}

export async function answer(question: string) {
  const rag = await getBinding('ACME_RAG')

  return rag.aiSearch({
    query: question,
    max_num_results: 5,
    filters: { type: 'eq', key: 'folder', value: 'articles/' },
  })
}
```

- **Indexing is not immediate.** A periodic job indexes new files; until then `search` won't find them. Show "indexing" in the UI using `all()` (`is_indexed`).
- **Filters:** `folder` and `filename` filter values are relative paths; the connector prefixes them. Without filters, search covers all of the module's files. A filter value plus the internal prefix may not exceed 64 characters; keep folder names short.
- Use folders to separate data sets inside one binding (`articles/`, `faq/`, `agents/<agentId>/`).
- Delete files when the source record is deleted, so answers don't cite removed content.
- Text formats index best (`.md`, `.txt`, `.html`); convert other content to text before `put`.

## Agents (AGENT bindings)

An agent is a stateful [Cloudflare Agents SDK](https://developers.cloudflare.com/agents/) class (a Durable Object): one instance per name (per user, conversation or record) with its own state, WebSockets and schedules. Use one when an AI conversation needs memory across requests or long-running, resumable work; for one-shot generation, call the `AI` binding from a service instead.

```json
// module dashnex.json — the binding name is the exported class name
{
  "bindings": {
    "AcmeSupportAgent": { "type": "AGENT", "description": "Answers customer questions about bookings" }
  }
}
```

```json
// module package.json — the agent ships in a ./worker entry
{
  "exports": {
    ".": { "types": "./dist/server.d.ts", "default": "./dist/server.js" },
    "./client": { "types": "./dist/client.d.ts", "default": "./dist/client.js" },
    "./worker": { "types": "./dist/worker.d.ts", "default": "./dist/worker.js" }
  },
  "dependencies": { "agents": "^0.10.2" }
}
```

```ts
// src/worker.ts — `dashnex build` generates `export { AcmeSupportAgent } from '@acme/bookings/worker'`
export { AcmeSupportAgent } from './agents/AcmeSupportAgent.js'
```

```ts
// src/agents/AcmeSupportAgent.ts
import { Agent } from 'agents'
import { getBinding } from '@dashnex/core'
import { createWorkersAI } from 'workers-ai-provider'
import { generateText } from 'ai'

type State = { messages: Array<{ role: 'user' | 'assistant'; content: string }> }

export class AcmeSupportAgent extends Agent<Env, State> {
  initialState: State = { messages: [] }

  async ask(question: string): Promise<string> {
    const ai = createWorkersAI({ binding: await getBinding('ACME_AI') })  // never this.env.ACME_AI
    const messages = [...this.state.messages, { role: 'user' as const, content: question }]
    const { text } = await generateText({ model: ai('@cf/meta/llama-3.1-8b-instruct'), messages })

    this.setState({ messages: [...messages, { role: 'assistant', content: text }].slice(-40) })

    return text
  }
}
```

```ts
// src/services/support.service.ts — calling the agent from a route or service
import { getBinding } from '@dashnex/core'
import { getAgentByName } from 'agents'

export async function askSupport(user: { id: string }, question: string): Promise<string> {
  const namespace = await getBinding('AcmeSupportAgent')
  if (!namespace) throw new Error('Support agent is not available')

  const agent = await getAgentByName(namespace, `user-${user.id}`)

  return agent.ask(question)          // RPC; or agent.fetch(request) for onRequest / WebSockets
}
```

- `AGENT` bindings are local Durable Objects, not connectors. `getBinding` returns the namespace, pinned to the app's data region for EU/US apps (since `@dashnex/core` 1.13.0).
- Name instances from authenticated data (`user-${user.id}`, a record id you checked access to), never from raw client input.
- Inside the agent, reach connectors with `getBinding`, never `this.env.X`.
- Keep state small (trim history); store durable business data in the module's D1 tables.
- `dashnex build` does not add Durable Object bindings to the generated local `wrangler.jsonc`, so check for a missing namespace and verify agent behaviour on a deployed app.

## Rules

- Every AI, RAG and Browser call is billed to the business: trigger them from explicit user actions, queues or schedules; cap sizes and counts; rate-limit visitor-facing endpoints ([abuse-protection.md](abuse-protection.md)).
- Validate and bound prompts built from user input (length limits, Zod). Treat model output as untrusted: escape it when rendering, never `eval` it or use it in SQL, and validate structured output with Zod before saving.
- Don't send personal data to a model unless the feature needs it; say in the README what data goes to AI.
- Long generations, crawls and bulk indexing belong in [queues.md](queues.md), not in request handlers.
- Tell the owner when AI is disabled or failing instead of failing silently.

## Checklist

- [ ] `AI` / `RAG` / `AGENT` bindings declared with module-prefixed names and real descriptions.
- [ ] All calls via `getBinding` per request; streams and `Response` bodies consumed.
- [ ] No provider API keys in the module; third-party models only through `gateway().run`.
- [ ] RAG: indexing state shown, files deleted with their source records, short folder filters.
- [ ] Agents: exported from `./worker` under the binding name, instance names from trusted ids.
- [ ] Usage bounded; user input validated; model output treated as untrusted.
