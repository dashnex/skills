# Abuse protection: rate limits, form tokens, honeypots, Turnstile

Read before you build anything anonymous visitors can reach (public routes, forms, webhooks, chat widgets, inbound email) or anything that triggers outside work with a cost (emails, SMS, Slack or webhook posts, AI calls, paid APIs). Use the shared toolkit in `@dashnex/core` and `@dashnex/auth`; never ship your own limiter.

## Contents

- [When it is required](#when-it-is-required)
- [Layers](#layers)
- [Rate limiting a route: RateLimitGuard](#rate-limiting-a-route-ratelimitguard)
- [Rate limiting anything: consumeRateLimit](#rate-limiting-anything-consumeratelimit)
- [Form tokens](#form-tokens)
- [Honeypot](#honeypot)
- [Cloudflare Turnstile](#cloudflare-turnstile)
- [Complete example: a public form](#complete-example-a-public-form)
- [Checklist for a public form](#checklist-for-a-public-form)

## When it is required

Marketplace rule: any entry point anonymous visitors can reach that makes your module do per-request work with an outside effect or cost, with no per-minute limit or grouping, is a **medium** review finding. That covers:

- Public API routes that create records or send anything.
- Listeners on events that strangers trigger (`contacts.optin_submitted`, `inbox.message_received`, `instrachat.message_received`, `emails.email_received`) when the listener posts to Slack, sends email/SMS, calls AI or a paid API.
- Inbound webhooks and public pages that call out.

Fix: `consumeRateLimit` keyed on the right subject, or group several events into one message (digest), or both. Never echo user-supplied text into a message sent to an unverified address.

## Layers

| Layer | From | Stops | Since |
|-------|------|-------|-------|
| Rate limit | `@dashnex/core` (`consumeRateLimit`), `@dashnex/auth` (`RateLimitGuard`) | Volume from one client or against one subject | core 1.5.0 (first registry release 1.6.0); auth 1.9.0 |
| Form token | `@dashnex/core` (`createFormToken`, `verifyFormToken`) | Scripts that post without loading the form, or instantly | core 1.5.0 |
| Honeypot | a pattern, no API | Bots that fill every field | — |
| Turnstile | `@dashnex/auth` (`isTurnstileEnabled`, `verifyTurnstile`) | Distributed bots; per app, opt-in | auth 1.9.0 |
| Validation | zod; `personNameSchema` from `@dashnex/auth` | Links and payloads in free-text fields | auth 1.9.0 |

`@dashnex/auth`'s registration (`POST /api/auth/register`, `useRegistrationProtection()`, `<RegistrationProtection />`) uses all of them and is the reference implementation. Declare the minimum versions in `peerDependencies`: `"@dashnex/core": ">=1.6.0"`, `"@dashnex/auth": ">=1.9.0"`.

## Rate limiting a route: RateLimitGuard

```ts
import type { AuthRoute } from '@dashnex/types'
import { RateLimitGuard } from '@dashnex/auth'

export const routes: AuthRoute[] = [
  {
    path: '/api/acme/crm/leads',
    methods: ['POST'],
    guards: [RateLimitGuard({ scope: 'acme-crm-lead', max: 10, windowSec: 60 })],
    handler: submitLead,
  },
]
```

- Counts requests per client IP (`getClientIp`: `cf-connecting-ip`, then `x-forwarded-for`, `x-real-ip`, else `0.0.0.0`) in a sliding window. Key: `auth:<scope>:<ip>`; make `scope` unique to your module and route. The guard runs before the handler, so invalid input counts too: leave room for a visitor who corrects a form a few times.
- Over the limit: **429** `{ success: false, error: 'Too many requests, please try again later' }` with `Retry-After`. Refused requests are not counted.
- **Fails open** when the database is unavailable: a limiter outage never locks users out.
- Everyone behind one NAT (offices, mobile carriers) shares a bucket. Auth's own limits as a guide: login 20/min, registration 5/10 min, forgot-password 6/10 min, code verify 20/10 min, change-password 10/10 min, resend-confirmation 3/10 min.
- Guards are enforced by auth's `core.params` listener; see [auth.md](auth.md). The message is exported as `RATE_LIMITED_MESSAGE`.

## Rate limiting anything: consumeRateLimit

For keys that are not an IP (a form, an API key, an email address, a webhook source, the whole app), in listeners, services and modules that don't depend on auth:

```ts
// src/services/lead-sms.service.ts
import { consumeRateLimit, HttpError } from '@dashnex/core'

const DAY = 86_400

// Call it before every text that a visitor can trigger
export async function assertLeadSmsAllowed(phone: string): Promise<void> {
  // One person's phone can't be flooded, from however many addresses
  const perPhone = await consumeRateLimit(`acme_crm:lead_sms:${phone}`, { max: 3, windowSec: DAY })
  // The bill has a ceiling, however many phones are used
  const perApp = perPhone.allowed
    && (await consumeRateLimit('acme_crm:lead_sms:app', { max: 200, windowSec: DAY })).allowed
  if (!perApp) throw new HttpError('Too many requests, please try again later', 429)
}
```

In a listener or a queue consumer there is nobody to answer: `return` (or add to a digest) instead of throwing.

**Which subject?** One limit per visitor (IP) is not enough when the work costs money or reaches a person: bots use many addresses. Add a limit per recipient and one for the whole app, and let the admin set the app's ceiling when it depends on their budget.

| Function | Does |
|----------|------|
| `consumeRateLimit(key, { max, windowSec }, db?)` | Records the hit only when the key has budget left, in one atomic step (since `@dashnex/core` 1.22.1). Returns `{ allowed, remaining, retryAfterSec }`. |
| `checkRateLimit(key, { max, windowSec }, db?)` | Reads only. |
| `recordRateLimitHit(key, { windowSec }, db?, { sweep? })` | Writes only (e.g. count failures, check before the attempt). |
| `sweepRateLimits(olderThanSec, db?)` | Deletes old rows for all keys. Not needed in normal use. |
| `getClientIp(request)` | Client IP as above. |

- Key convention: `<module>:<action>:<subject>` (`acme_crm:lead:203.0.113.5`, `acme_crm:sms:+15550101234`).
- **Concurrent requests:** since `@dashnex/core` 1.22.1 `consumeRateLimit` never lets more than `max` hits through, however many requests arrive at once; a refused call records nothing. In 1.22.0 and older a burst could exceed `max`: declare `"@dashnex/core": ">=1.22.1"` in `peerDependencies` when the limit protects cost or security. `checkRateLimit` followed by `recordRateLimitHit` is still two steps, so a burst can exceed the limit: use that pair only when going over the limit is harmless. To limit guesses (passwords, codes), call `consumeRateLimit` **before** comparing the guess: counting only after a wrong one lets a burst of guesses through before the first is counted.
- These functions **throw** when the database fails, so the work is refused: right for limits on cost or security. For a convenience limit catch the error and continue, as `RateLimitGuard` does.
- **A window is at most a day (`windowSec: 86_400`).** Rows older than a day are deleted for all keys, so a weekly or monthly limit would silently let more through: count those in your own table.
- `max` is at least 1; with 0 the call throws. When an admin can switch the work off, check that before the limiter. Each call reads all of the key's hits in the window, so keep `max` in the hundreds.
- To set `Retry-After`, return `Response.json({ success: false, error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': String(result.retryAfterSec) } })` instead of throwing.
- Storage: table `core_rate_limits` in `CORE_DB`, created by core's migration `004_create_rate_limits.sql` (applied by `dashnex db migrate`). Each write prunes that key's expired rows and about 1 in 50 writes sweeps day-old rows, so no schedule is needed.
- Tests: pass an in-memory SQLite Drizzle database as `db` to run the real SQL. Each call costs a few D1 queries: don't call it in tight loops.

## Form tokens

Prove the form was loaded before it was submitted, and not too long before.

See the [complete example](#complete-example-a-public-form).

- `scope` must match on both sides; use `<module>:<form>` so a token can't be replayed on another form.
- `check.reason`: `'invalid'` (bad signature, wrong scope, malformed), `'too_young'` (default under 2 s), `'expired'` (default over 1 h).
- Fetch the token when the page mounts, and never send it before it is 2 s old, or a quick visitor (browser autofill) is refused. The same token stays valid after a validation error; fetch a new one only when it was refused.
- Return it from an API route, never from a page rendered on the server: a cached page would hand out expired tokens.
- Tokens are HMAC-SHA256 signed with `AUTH_JWT_SECRET`, else `DASHNEX_OAUTH_CLIENT_SECRET`, else a built-in constant: zero configuration.
- Tokens are not single-use: a speed bump, not a gate. Always combine with a rate limit.

## Honeypot

Render an extra text input (auth names it `website`; pick a name your form doesn't really use) that humans never see: visually hidden with `sr-only`, `tabIndex={-1}`, `autoComplete="off"`, inside an `aria-hidden` wrapper. Not `display: none`: some bots skip invisible fields. Submit it with the form. On the server, a non-empty value means a bot: answer exactly as for a real submission and create nothing, so the bot has nothing to learn from. Auth treats requests without a `User-Agent` header the same way.

## Cloudflare Turnstile

Opt-in per app, because a widget is bound to hostnames. An app enables it by setting `TURNSTILE_SITE_KEY` (var) and `TURNSTILE_SECRET_KEY` (secret); with either missing, everything below is skipped.

```ts
import { isTurnstileEnabled, verifyTurnstile } from '@dashnex/auth'
import { getClientIp } from '@dashnex/core'

if (isTurnstileEnabled() && !(await verifyTurnstile(body.turnstileToken, getClientIp(request)))) {
  throw new HttpError('Verification failed, please try again', 400)
}
```

- Verify last, after validation, the form token and the rate limit: it is an outside call.
- A Turnstile token works once and for 5 minutes. After any failed submit reset the widget, or the next try is always refused.
- `verifyTurnstile(token, ip?)` calls Cloudflare siteverify and **fails closed**: a missing token, rejected token, non-2xx answer or network error returns `false`.
- The browser needs the site key. Inside a prebuilt module never read `process.env.NEXT_PUBLIC_*`; return `process.env.TURNSTILE_SITE_KEY` from your token endpoint only when `isTurnstileEnabled()` (auth's `GET /api/auth/register/token` returns `turnstileSiteKey`), then render the widget with `https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit` (`TURNSTILE_SCRIPT_URL` from `@dashnex/auth/client`). `<RegistrationProtection />` does this for sign-up; copy its approach.
- Test keys work on any hostname: site key `1x00000000000000000000AA` always passes, `2x00000000000000000000AB` always fails, `3x00000000000000000000FF` forces the interactive challenge; secret `1x0000000000000000000000000000000AA` accepts, `2x0000000000000000000000000000000AA` rejects.
- With a Content-Security-Policy, allow `https://challenges.cloudflare.com` in `script-src` and `frame-src`.

## Complete example: a public form

Server: the schema, two routes and their handlers.

```ts
// src/schemas/lead.schema.ts
import { z } from 'zod'
import { personNameSchema } from '@dashnex/auth'

export const leadSchema = z.object({
  name: personNameSchema,                              // no links, addresses or markup
  email: z.email().max(254),
  message: z.string().trim().max(2000).default(''),
})

export type LeadInput = z.input<typeof leadSchema>
export type NewLead = z.output<typeof leadSchema>
```

```ts
// src/routes/lead.ts
import { createFormToken, getClientIp, HttpError, verifyFormToken } from '@dashnex/core'
import { isTurnstileEnabled, verifyTurnstile } from '@dashnex/auth'
import { leadSchema, type LeadInput } from '../schemas/lead.schema.js'
import { getLeads } from '../services/lead.service.js'

const SCOPE = 'acme_crm:lead'

type LeadBody = LeadInput & { _token?: string; _payload?: string; fax?: string; turnstileToken?: string }

export async function leadToken() {
  const { token, payload } = await createFormToken(SCOPE)

  return { token, payload, turnstileSiteKey: isTurnstileEnabled() ? process.env.TURNSTILE_SITE_KEY : undefined }
}

export async function submitLead(request: Request) {
  const body = (await request.json()) as LeadBody
  if (body.fax) return                                 // honeypot: same answer as a real one, nothing saved

  const input = leadSchema.parse(body)                 // 422 before anything is counted or checked

  const check = await verifyFormToken(String(body._token ?? ''), String(body._payload ?? ''), SCOPE)
  if (!check.valid) throw new HttpError('Please try again in a moment', 400)

  if (isTurnstileEnabled() && !(await verifyTurnstile(body.turnstileToken, getClientIp(request)))) {
    throw new HttpError('Verification failed, please try again', 400)
  }

  const service = await getLeads()
  await service.createLead(input)
}
```

```ts
// src/routes/index.ts
import type { AuthRoute } from '@dashnex/types'
import { RateLimitGuard } from '@dashnex/auth'
import { leadToken, submitLead } from './lead.js'

export const routes: AuthRoute[] = [
  { path: '/api/acme/crm/leads/token', methods: ['GET'], handler: leadToken },
  {
    path: '/api/acme/crm/leads',
    methods: ['POST'],
    guards: [RateLimitGuard({ scope: 'acme-crm-lead', max: 10, windowSec: 60 })],
    handler: submitLead,
  },
]
```

Browser: `request` and `ApiError` come from `src/services/client/api.ts` in [ui.md](ui.md#data-fetching).

```ts
// src/services/client/leads.ts
import type { LeadInput } from '../../schemas/lead.schema.js'
import { request } from './api.js'

const MIN_AGE_MS = 2_000                               // the server refuses younger tokens

export interface LeadToken { token: string; payload: string; turnstileSiteKey?: string; receivedAt: number }

export async function getLeadToken(): Promise<LeadToken> {
  const token = await request<Omit<LeadToken, 'receivedAt'>>('/api/acme/crm/leads/token')

  return { ...token, receivedAt: Date.now() }
}

export async function submitLead(input: LeadInput & { fax: string }, { token, payload, receivedAt }: LeadToken) {
  const wait = receivedAt + MIN_AGE_MS - Date.now()
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))

  await request<void>('/api/acme/crm/leads', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...input, _token: token, _payload: payload }),
  })
}
```

```tsx
// src/components/LeadForm.tsx
'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { useTranslations } from '@dashnex/core/client'
import { Alert, AlertDescription, Button, ErrorMessage, Field, Input, Label, Text } from '@dashnex/ui/client'
import { ApiError } from '../services/client/api.js'
import { getLeadToken, submitLead, type LeadToken } from '../services/client/leads.js'

export function LeadForm() {
  const t = useTranslations('@acme/crm')
  const [token, setToken] = useState<LeadToken | null>(null)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [fax, setFax] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle')

  useEffect(() => {
    let cancelled = false

    const load = async () => {
      try {
        const loaded = await getLeadToken()
        if (!cancelled) setToken(loaded)
      } catch (e) {
        console.error('Loading the form token failed', e)     // submit tries again
      }
    }
    load()

    return () => { cancelled = true }
  }, [])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setState('sending')
    setFieldErrors({})
    setError(null)
    try {
      const current = token ?? (await getLeadToken())
      setToken(current)
      await submitLead({ name, email, fax }, current)
      setState('sent')
    } catch (err) {
      if (err instanceof ApiError && err.status === 400) setToken(null)     // expired: the next try gets a new one
      const issues = err instanceof ApiError ? err.issues : []
      setFieldErrors(Object.fromEntries(issues.map((issue) => [issue.field, issue.message])))
      if (issues.length === 0) setError(err instanceof ApiError ? err.message : t('errors.saveFailed'))
      setState('idle')
    }
  }

  if (state === 'sent') return <Text>{t('lead.thanks')}</Text>

  return (
    <form onSubmit={submit} className="space-y-4">
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      <Field>
        <Label>{t('lead.name')}</Label>
        <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" invalid={!!fieldErrors.name} />
        {fieldErrors.name && <ErrorMessage>{fieldErrors.name}</ErrorMessage>}
      </Field>
      <Field>
        <Label>{t('lead.email')}</Label>
        <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" invalid={!!fieldErrors.email} />
        {fieldErrors.email && <ErrorMessage>{fieldErrors.email}</ErrorMessage>}
      </Field>
      <div aria-hidden="true" className="sr-only">
        <input name="fax" tabIndex={-1} autoComplete="off" value={fax} onChange={(e) => setFax(e.target.value)} />
      </div>
      <Button type="submit" disabled={state === 'sending'}>{t('lead.send')}</Button>
    </form>
  )
}
```

The form leaves the Turnstile widget out: when `token.turnstileSiteKey` is set, render it as `<RegistrationProtection />` does and send its answer as `turnstileToken`. Without it every submit is refused in an app that has Turnstile on, so either build both halves or leave the check out of the handler.

## Checklist for a public form

1. `RateLimitGuard` on the route; `consumeRateLimit` per recipient and for the whole app when a submit sends something or costs money.
2. zod validation: lengths and formats; free text that ends up in an email has no links (`personNameSchema` for names).
3. Honeypot field; filled → fake success, nothing created.
4. Form token minted on mount, verified on submit, with a module-scoped `scope`.
5. Turnstile check when the app has it configured.
6. Nothing user-supplied is echoed into a message to an unverified address, and an address joins a mailing list only after its owner confirms it.
7. Listeners and follow-up work with an outside cost are limited or grouped, and run after the response (`waitUntil`, see [best-practices.md](best-practices.md)).
