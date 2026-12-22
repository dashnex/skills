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

- Counts requests per client IP (`getClientIp`: `cf-connecting-ip`, then `x-forwarded-for`, `x-real-ip`, else `0.0.0.0`) in a sliding window. Key: `auth:<scope>:<ip>`; make `scope` unique to your module and route.
- Over the limit: **429** `{ success: false, error: 'Too many requests, please try again later' }` with `Retry-After`. Refused requests are not counted.
- **Fails open** when the database is unavailable: a limiter outage never locks users out.
- Everyone behind one NAT (offices, mobile carriers) shares a bucket. Auth's own limits as a guide: login 20/min, registration 5/10 min, forgot-password 6/10 min, code verify 20/10 min, change-password 10/10 min, resend-confirmation 3/10 min.
- Guards are enforced by auth's `core.params` listener; see [auth.md](auth.md). The message is exported as `RATE_LIMITED_MESSAGE`.

## Rate limiting anything: consumeRateLimit

For keys that are not an IP (a form, an API key, an email address, a webhook source, the whole app), in listeners, services and modules that don't depend on auth:

```ts
import { consumeRateLimit, HttpError } from '@dashnex/core'

export async function notifySlack(formId: string, text: string) {
  let limit
  try {
    limit = await consumeRateLimit(`acme_crm:slack:${formId}`, { max: 20, windowSec: 60 })
  } catch (error) {
    console.error('rate limiter unavailable', error)   // fail open, like RateLimitGuard
  }
  if (limit && !limit.allowed) return                    // or queue a digest
  await postToSlack(text)
}

// in a route handler: refuse with 429
const result = await consumeRateLimit(`acme_crm:export:${apiKeyId}`, { max: 100, windowSec: 3600 })
if (!result.allowed) throw new HttpError('Too many requests', 429)
```

| Function | Does |
|----------|------|
| `consumeRateLimit(key, { max, windowSec }, db?)` | Records the hit only when the key has budget left, in one atomic step (since `@dashnex/core` 1.22.1). Returns `{ allowed, remaining, retryAfterSec }`. |
| `checkRateLimit(key, { max, windowSec }, db?)` | Reads only. |
| `recordRateLimitHit(key, { windowSec }, db?, { sweep? })` | Writes only (e.g. count failures, check before the attempt). |
| `sweepRateLimits(olderThanSec, db?)` | Deletes old rows for all keys. Not needed in normal use. |
| `getClientIp(request)` | Client IP as above. |

- Key convention: `<module>:<action>:<subject>` (`acme_crm:lead:203.0.113.5`, `acme_crm:sms:+15550101234`).
- **Concurrent requests:** since `@dashnex/core` 1.22.1 `consumeRateLimit` never lets more than `max` hits through, however many requests arrive at once; a refused call records nothing. In 1.22.0 and older a burst could exceed `max`: declare `"@dashnex/core": ">=1.22.1"` in `peerDependencies` when the limit protects cost or security. `checkRateLimit` followed by `recordRateLimitHit` is still two steps, so a burst can exceed the limit: use that pair only when going over the limit is harmless. To limit guesses (passwords, codes), call `consumeRateLimit` **before** comparing the guess: counting only after a wrong one lets a burst of guesses through before the first is counted.
- These functions **throw** when the database fails. Decide: fail open (wrap in `try/catch`, as above) for convenience limits, fail closed for cost or security limits.
- To set `Retry-After`, return `Response.json({ success: false, error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': String(result.retryAfterSec) } })` instead of throwing.
- Storage: table `core_rate_limits` in `CORE_DB`, created by core's migration `004_create_rate_limits.sql` (applied by `dashnex db migrate`). Each write prunes that key's expired rows and about 1 in 50 writes sweeps day-old rows, so no schedule is needed.
- Tests: pass an in-memory SQLite Drizzle database as `db` to run the real SQL. Each call costs a few D1 queries: don't call it in tight loops.

## Form tokens

Prove the form was loaded before it was submitted, and not too long before.

```ts
import { createFormToken, verifyFormToken } from '@dashnex/core'

// GET /api/acme/crm/leads/token — the page calls it on mount
export async function leadToken() {
  return createFormToken('acme_crm:lead')          // { token, payload }
}

// POST /api/acme/crm/leads — the page sends _token and _payload back
const check = await verifyFormToken(body._token, body._payload, 'acme_crm:lead', { minAgeMs: 2000, maxAgeMs: 3_600_000 })
if (!check.valid) throw new HttpError('Please reload the page and try again', 400)
```

- `scope` must match on both sides; use `<module>:<form>` so a token can't be replayed on another form.
- `check.reason`: `'invalid'` (bad signature, wrong scope, malformed), `'too_young'` (default under 2 s), `'expired'` (default over 1 h).
- Fetch the token when the page mounts, never on submit, or your own users trip the minimum age. After a failed submit, fetch a new one.
- Tokens are HMAC-SHA256 signed with `AUTH_JWT_SECRET`, else `DASHNEX_OAUTH_CLIENT_SECRET`, else a built-in constant: zero configuration.
- Tokens are not single-use: a speed bump, not a gate. Always combine with a rate limit.

## Honeypot

Render an extra text input (auth names it `website`) that humans never see: visually hidden with `sr-only`, `tabIndex={-1}`, `autoComplete="off"`, inside an `aria-hidden` wrapper. Not `display: none`: some bots skip invisible fields. Submit it with the form. On the server, a non-empty value means a bot: answer `{ success: true }` and create nothing, so the bot has nothing to learn from. Auth treats requests without a `User-Agent` header the same way.

## Cloudflare Turnstile

Opt-in per app, because a widget is bound to hostnames. An app enables it by setting `TURNSTILE_SITE_KEY` (var) and `TURNSTILE_SECRET_KEY` (secret); with either missing, everything below is skipped.

```ts
import { isTurnstileEnabled, verifyTurnstile } from '@dashnex/auth'
import { getClientIp } from '@dashnex/core'

if (isTurnstileEnabled() && !(await verifyTurnstile(body.turnstileToken, getClientIp(request)))) {
  throw new HttpError('Verification failed, please try again', 400)
}
```

- `verifyTurnstile(token, ip?)` calls Cloudflare siteverify and **fails closed**: a missing token, rejected token, non-2xx answer or network error returns `false`.
- The browser needs the site key. Inside a prebuilt module never read `process.env.NEXT_PUBLIC_*`; return the key from your token endpoint only when Turnstile is enabled (auth's `GET /api/auth/register/token` returns `turnstileSiteKey`), then render the widget with `https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit` (`TURNSTILE_SCRIPT_URL` from `@dashnex/auth/client`). `<RegistrationProtection />` does this for sign-up; copy its approach.
- Test keys work on any hostname: site key `1x00000000000000000000AA` always passes, `2x00000000000000000000AB` always fails, `3x00000000000000000000FF` forces the interactive challenge; secret `1x0000000000000000000000000000000AA` accepts, `2x0000000000000000000000000000000AA` rejects.
- With a Content-Security-Policy, allow `https://challenges.cloudflare.com` in `script-src` and `frame-src`.

## Checklist for a public form

1. `RateLimitGuard` on the route, or `consumeRateLimit` keyed on the right subject.
2. zod validation: lengths and formats; free text that ends up in an email has no links (`personNameSchema` for names).
3. Honeypot field; filled → fake success, nothing created.
4. Form token minted on mount, verified on submit, with a module-scoped `scope`.
5. Turnstile check when the app has it configured.
6. Nothing user-supplied is echoed into a message to an unverified address.
7. Listeners and follow-up work with an outside cost are limited or grouped, and run after the response (`waitUntil`, see [best-practices.md](best-practices.md)).
