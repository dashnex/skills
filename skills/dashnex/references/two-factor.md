# Two-factor authentication: providers and step-up

Read when you build a module that delivers sign-in codes (SMS, WhatsApp, voice, email, authenticator app), or when your module has a critical action (payout details, deleting data, changing credentials) that should ask for a fresh code. Since `@dashnex/auth` 1.10.10.

## Contents

- [Who does what](#who-does-what)
- [Rules auth enforces](#rules-auth-enforces)
- [Write a provider](#write-a-provider)
- [Provider errors](#provider-errors)
- [When the provider is switched off](#when-the-provider-is-switched-off)
- [Step-up for your own critical actions](#step-up-for-your-own-critical-actions)
- [Events and UI pieces](#events-and-ui-pieces)
- [Checklist](#checklist)

## Who does what

`@dashnex/auth` owns two-factor authentication: who has it on, the code step at sign-in, the "confirm it's you" step before critical changes, the limits and the UI. It never delivers codes. A **provider** module does: it sends a code to a destination and checks it. `@dashnex/twilio` (SMS) is the reference provider. Every provider gives users the same experience.

2FA exists only while a provider is ready: with none, there is no 2FA card in My Account → Security, no sign-in code and no step-up. Provider sign-in (DashNex ID, Google…), impersonation and token refresh never ask for a code.

## Rules auth enforces

Whatever the provider does (`SECOND_FACTOR_RULES` from `@dashnex/auth`):

| Rule | Value |
|------|-------|
| Second factors per user | One provider, one destination |
| Code lifetime | 5 minutes (auth refuses the code without asking the provider) |
| Wrong tries per code | 5 |
| Resend cooldown | 60 seconds |
| Codes per user per hour | 5 |
| Step-up grant | Single use, 5 minutes, bound to the session |

A new code cancels the previous one (auth calls the provider's `cancel`). Expired challenges are deleted by auth's hourly schedule. Do not re-implement any of these limits in the provider; keep only the delivery service's own limits.

Since `@dashnex/auth` 1.16.1 the hourly limit and the resend cooldown also hold when requests arrive at the same moment. A code counts before `send` is called, and is given back when `send` throws: throw a `SecondFactorError` whenever nothing was delivered, so the user can try again at once, and never return normally after a failed delivery.

## Write a provider

Register on `auth.second_factor_providers_get` (constant `SECOND_FACTOR_PROVIDERS_GET_EVENT`) by pushing your provider into `context.providers`.

```ts
// src/provider/acme-sms.provider.ts
import { SecondFactorError, type SecondFactorProvider, type SecondFactorProvidersContext } from '@dashnex/auth'
import { getAcmeSettings } from '../services/settings.service.js'
import { acmeApi } from '../services/acme-api.js'

export const ACME_SMS_PROVIDER_ID = 'acme-sms'

export const acmeSmsProvider: SecondFactorProvider = {
  id: ACME_SMS_PROVIDER_ID,  // unique, stored on each enrollment: never change it
  channel: 'sms',            // 'sms' | 'whatsapp' | 'voice' | 'email' | 'totp' | …; picks the UI wording
  label: 'SMS',              // shown to users: "Since Nov 5, 2026 · SMS"
  destination: 'phone',      // 'phone' | 'email' | 'none': what the user enters when turning 2FA on

  async isReady() {
    return !!(await getAcmeSettings())          // configured and usable right now; keep it cheap
  },

  async normalizeDestination(input) {
    const value = input.replace(/[^\d+]/g, '')
    if (!/^\+[1-9]\d{6,14}$/.test(value)) throw new SecondFactorError('invalid_destination')
    return { value, display: value }            // value: E.164; display: shown to the user
  },

  async send({ destination, locale, purpose }) {
    const id = await acmeApi.sendCode(destination, locale)   // purpose: 'enroll' | 'login' | 'disable' | 'step_up'
    return { reference: id }                    // passed back to check / cancel
  },

  async check({ destination, code, reference }) {
    return acmeApi.checkCode(reference, code)   // true when correct; false for wrong or expired
  },

  async cancel({ reference }) {
    if (reference) await acmeApi.cancel(reference)   // optional
  },
}

export async function onSecondFactorProvidersGet(context: SecondFactorProvidersContext) {
  context.providers.push(acmeSmsProvider)
}
```

```ts
// src/server.ts
import { onSecondFactorProvidersGet } from './provider/acme-sms.provider.js'

export default {
  // …
  listeners: [{ event: 'auth.second_factor_providers_get', handler: onSecondFactorProvidersGet }],
}
```

| Member | Contract |
|--------|----------|
| `id`, `channel`, `label`, `destination` | Static description. `id` is persisted with every enrollment. |
| `isReady()` | `true` when configured and usable now. Called on every 2FA decision: read cached settings, no outside calls. |
| `normalizeDestination(input)` | Validate and normalise what the user typed; return `{ value, display }`. Throw `SecondFactorError('invalid_destination')` when unusable. |
| `send({ destination, locale, purpose })` | Deliver a code in `locale`; return `{ reference? }` (e.g. the delivery service's verification id). If you generate codes yourself, store only a hash. |
| `check({ destination, code, reference })` | `true` when the code is correct. Never throw for a wrong code. |
| `cancel?({ destination, reference })` | Optional: cancel a pending code that a new one replaced. |

- Store the delivery service's credentials encrypted or as server-only options (`setOption(key, value, { serverOnly: true })`, `@dashnex/system` 1.16.0+); see [bindings.md](bindings.md). Never log credentials, codes or full destinations.
- Peer dependency: `"@dashnex/auth": ">=1.10.10"`.

## Provider errors

Throw `SecondFactorError(code)`; auth shows its own message, nothing provider-specific reaches the user.

| Code | When |
|------|------|
| `invalid_destination` | Not a valid or reachable destination (landline, bad format, not covered) |
| `rate_limited` | The delivery service's own limits |
| `blocked` | Fraud protection, blocked country |
| `unavailable` | Bad credentials, outage, timeout |

Anything else thrown counts as `unavailable`. `isSecondFactorError(error)` recognises the error across package copies.

## When the provider is switched off

When an admin removes your provider's settings (or it otherwise stops being usable for good), turn 2FA off for its users:

```ts
import { getSecondFactors } from '@dashnex/auth'
import { ACME_SMS_PROVIDER_ID } from '../provider/acme-sms.provider.js'

const usersTurnedOff = await (await getSecondFactors()).disableProvider(ACME_SMS_PROVIDER_ID)
```

Every enrollment for that provider is removed; those users sign in without a code. As a safety net, an enrollment whose provider isn't ready at sign-in or step-up is removed too. Tell the admin how many users were affected.

## Step-up for your own critical actions

Ask users who have 2FA for a fresh code before a critical change. Users without 2FA pass straight through.

Server: add `SecondFactorGuard(purpose)` next to `roles` (the guard skips unauthenticated requests: `roles` must establish the user).

```ts
import type { AuthRoute } from '@dashnex/types'
import { SecondFactorGuard } from '@dashnex/auth'

export const routes: AuthRoute[] = [
  { path: '/api/acme/crm/payout-account', methods: ['PUT'], roles: ['admin'], guards: [SecondFactorGuard('step_up')], handler: updatePayoutAccount },
]
```

Without a valid grant in the `X-Second-Factor` header (`SECOND_FACTOR_HEADER`), the route answers **403** `{ success: false, error: 'second_factor_required', code: 'second_factor_required', purpose }`. Inside a handler or service use `await requireSecondFactor(request, purpose)` → `{ ok: true } | { ok: false, response }`.

Client: `useSecondFactor()` from `@dashnex/auth/client`.

```tsx
import { useAuth, useSecondFactor, SecondFactorCancelled } from '@dashnex/auth/client'

const { fetch } = useAuth()
const { confirm, headers } = useSecondFactor()

async function save(body: string) {
  try {
    const grant = await confirm('step_up', 'payout-account')   // null for users without 2FA
    await fetch('/api/acme/crm/payout-account', { method: 'PUT', headers: headers(grant), body })
  } catch (error) {
    if (error instanceof SecondFactorCancelled) return          // user cancelled or the code could not be sent
    throw error
  }
}
```

| `useSecondFactor()` returns | Meaning |
|-----------------------------|---------|
| `confirm(purpose = 'step_up', action?)` | Sends a code, shows auth's code dialog, resolves with the grant. `purpose`: `'step_up'` or `'disable'`; `action` is a label for your action. Rejects with `SecondFactorCancelled` (`error.code` says why). |
| `headers(grant)` | Headers carrying the grant (empty for `null`). |
| `required` | The user has 2FA on. |
| `loading` | Status still loading. |
| `destination` | The enrolled destination as the provider displays it, or `null`. |

A grant is single use: call `confirm` again for each guarded request.

## Events and UI pieces

| Item | Use |
|------|-----|
| `auth.second_factor_enabled` (`SECOND_FACTOR_ENABLED_EVENT`) | Announced after a user turned 2FA on: `{ user, providerId, destination, destinationType }`. `@dashnex/contacts` saves the phone on a contact that has none. Listener errors never undo the enrollment. |
| `useSecondFactorStatus()` | Client: the user's 2FA status. |
| `SecondFactorBlock`, `SecondFactorLoginStep`, `CodeStep`, `PhoneInput` | Client components auth already uses on the Security tab and the login page. Reuse instead of building your own code inputs. |
| `maskDestination(display)` | `"•••• 1234"` form for sign-in screens. |

Other auth events: [events.md](events.md). Guards and roles: [auth.md](auth.md).

## Checklist

1. Provider `id` is unique and stable; `isReady()` is cheap and reflects real configuration.
2. Destinations are normalised (E.164 for phones); invalid ones throw `invalid_destination`.
3. Only `SecondFactorError` codes reach auth; nothing provider-specific or secret is logged or shown.
4. No duplicate of auth's expiry, attempt, resend or hourly limits in the provider.
5. Switching the provider off calls `disableProvider(id)`.
6. Critical routes use `roles` plus `SecondFactorGuard`; the client gets the grant with `confirm()` per request and handles `SecondFactorCancelled`.
7. `peerDependencies` include `"@dashnex/auth": ">=1.10.10"`.
