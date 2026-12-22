# Authentication, current user, roles and guards

Read before you protect a route or page, read the signed-in user, declare roles or write a guard. `@dashnex/auth` owns users, sessions, roles and route guards; server code imports from `@dashnex/auth`, browser code from `@dashnex/auth/client`.

## Contents

- [Roles](#roles)
  - [Module roles](#module-roles)
- [Protecting routes](#protecting-routes)
- [Guards](#guards)
- [Current user on the server](#current-user-on-the-server)
- [Current user in the browser](#current-user-in-the-browser)
- [Pages, menus and UI checks](#pages-menus-and-ui-checks)
- [Auth events](#auth-events)
  - [Refusing a sign-up](#refusing-a-sign-up)
  - [Erased and deleted contacts](#erased-and-deleted-contacts)
- [Checklist](#checklist)

## Roles

Roles are not a fixed list. Every module declares roles and what each inherits in its `dashnex.json`; DashNex merges them into one hierarchy. The base, from `@dashnex/auth`:

```jsonc
{
  "roles": {
    "owner": ["admin", "auth:roles:write"],
    "admin": ["user"],
    "user": ["guest"],
    "guest": [],
    "auth:roles:write": []
  }
}
```

So `owner` → `admin` → `user` → `guest`.

- Inheritance is recursive: a role satisfies every role in its inherited set. An `owner` passes an `admin` or `user` check; never list `['owner', 'admin']` when `['admin']` already covers both.
- Someone with `auth:roles:write` (owners have it) grants `owner`, `admin` and `auth:roles:write` from the contact page or `PATCH /api/auth/users/:id/roles` (since `@dashnex/auth` 1.9.0), never to themselves. Every account keeps `user`.

**Which role to use**

| What you protect | Role |
|---|---|
| Admin pages, their API routes, menu items and MCP tools | `admin` |
| A signed-in person's own data | `user`, plus a check that the record is theirs |
| External API routes (`/api/v1/…`) | your module role, e.g. `acme_crm:read` |

### Module roles

A module adds roles named `<namespace>_<address>:<action>`:

```jsonc
// dashnex.json of @acme/crm
{ "roles": { "acme_crm:write": ["acme_crm:read"], "acme_crm:read": [] } }
```

- **Owners and admins do not have them.** With the roles above, `roles: ['acme_crm:read']` on an app route or page answers 403 to everyone, the owner included. They are meant for External API keys, which the owner gives these roles ([external-api.md](external-api.md)).
- The platform has no screen that gives a module role to a person. If the same check must also work inside the app, let admins inherit it: `"admin": ["acme_crm:write"]`. Roles of all modules are merged, so this adds to `admin` and removes nothing.
- Give the built-in roles only roles of your own module. Never let `user` or `guest` inherit a role that opens admin data, and never let a role inherit itself through others (`a` → `b` → `a`): the hierarchy is shared, so this breaks access checks in the whole app.
- A required `acme_crm:*` matches only roles the user holds directly, not inherited ones. Name the role instead.

`hasRole(user, roles, mode?)` (server and client):

| Call | True when |
|------|-----------|
| `hasRole(user, 'admin')` | The user has `admin` or a role inheriting it. |
| `hasRole(user, ['admin', 'acme_crm:write'])` | Any of them (`mode` `'any'`, the default). |
| `hasRole(null, …)` | Never. |
| `hasRole(user, ['admin', 'acme_crm:write'], 'all')` | All of them. |
| `hasRole(user, 'admin', 'exact')` | The literal role, no inheritance. With a list, all of them. |

Also exported: `getRoles()` (merged hierarchy), `getInheritedRoles(role)`, `matchesRole(userRole, requiredRole)`.

## Protecting routes

Add `roles` and/or `guards` to a route (`AuthRoute` from `@dashnex/types`). `@dashnex/auth`'s `core.params` listener (priority 100) enforces them on every request:

1. Route has `roles` → `AuthGuard` resolves the user from the `Authorization: Bearer` token: none or invalid → **401** `{ success: false, error: 'Unauthorized' }`. Then `CheckRolesGuard` → **403** `Forbidden` when `hasRole(user, route.roles)` fails.
2. Each `guards` entry runs in order; a falsy result → **403** `Forbidden`, unless the guard already set `context.response` (that response is kept).
3. A route with no `roles` (or `roles: []`) and no `guards` is **public**.

```ts
// src/routes/index.ts
import type { AuthRoute } from '@dashnex/types'
import { RateLimitGuard } from '@dashnex/auth'
import { OwnsDealGuard } from '../guards/owns-deal.guard.js'
import { listDeals, closeMyDeal, submitLead } from './deal.js'

export const routes: AuthRoute[] = [
  { path: '/api/acme/crm/deals', methods: ['GET'], roles: ['admin'], handler: listDeals },
  { path: '/api/acme/crm/my/deals/:id/close', methods: ['POST'], roles: ['user'], guards: [OwnsDealGuard], handler: closeMyDeal },
  { path: '/api/acme/crm/leads', methods: ['POST'], guards: [RateLimitGuard({ scope: 'acme-crm-lead', max: 10, windowSec: 60 })], handler: submitLead },
]
```

- The route-level role check is the access control. Don't repeat it inside the handler, and don't add `'owner'` next to `'admin'`.
- Enforcement needs `@dashnex/auth` installed (every DashNex app has it); declare it in `peerDependencies`.
- More on route shape and handlers: [routes.md](routes.md).

## Guards

A guard is `(context: AuthContext) => Promise<boolean | CoreContext>`. Return `false` to deny, the context or `true` to allow. Put each guard in its own file under `src/guards/<name>.guard.ts`. For one or two routes, a service method that loads the record for the current user and answers 404 otherwise is simpler; write a guard when several routes share the check.

```ts
// src/guards/owns-deal.guard.ts
import type { AuthContext, Guard } from '@dashnex/types'
import { getDeals } from '../services/deal.service.js'

export const OwnsDealGuard: Guard<AuthContext> = async (context) => {
  try {
    const deal = await (await getDeals()).findDealById(context.params?.id ?? '')   // null when missing
    if (deal && deal.ownerId === context.user?.id) return context

    // The same 404 for a missing and a foreign deal, so ids can't be probed
    context.response = Response.json({ success: false, error: 'Deal not found' }, { status: 404 })
    return false
  } catch (error) {
    console.error('OwnsDealGuard failed', error)
    return false
  }
}
```

- **Catch errors in a guard** and return `false` (or set `context.response`). Since `@dashnex/auth` 1.16.2 a guard that throws refuses the request with a plain 500; before, the handler ran. Require `"@dashnex/auth": "^1.16.2"` if you use your own guards.
- `context.user` is set only when the route has `roles` (by `AuthGuard`, which runs first). On a public route a guard sees no user; call `getUser(context.request)` if it needs one.
- To answer something other than 403, set `context.response` before returning `false`.
- `context.params` holds the route params; `context.route` the matched route.

Built-in guards (server, `@dashnex/auth`):

| Guard | Does | Since |
|-------|------|-------|
| `AuthGuard` | Resolves the user, sets `context.user`; `false` without a valid token. Runs automatically for routes with `roles`. | 1.0 |
| `CheckRolesGuard` | `hasRole(context.user, route.roles)`. Runs automatically. | 1.0 |
| `RateLimitGuard({ scope, max, windowSec })` | Per-IP limit, key `auth:<scope>:<ip>`; 429 with `Retry-After`. Fails open if the database is down. See [abuse-protection.md](abuse-protection.md). | 1.9.0 |
| `FeatureGuard('registration' \| 'loginForm' \| 'passwordRecovery')` | 403 `Access denied` when the admin switched that auth feature off. For auth's own flows. | 1.9.0 |
| `SecondFactorGuard(purpose)` | Users with 2FA must send a fresh code grant in `X-Second-Factor`. Pair it with `roles`. See [two-factor.md](two-factor.md). | 1.10.10 |

## Current user on the server

| Need | Use |
|------|-----|
| User in a handler of a route with `roles` | `(context as AuthContext).user` (third handler argument). Already loaded by `AuthGuard`; `{ id, username, roles, … }`. |
| User anywhere else (public route, service, listener with a request) | `await getUser(request)` → `User \| null`. |
| User with contact details | `await (await getAuth()).formatUserWithContact(user)` → `{ id, username, roles, isConfirmed, locale, contact? }`. |
| Was the request made in an admin's "View as" session? | `await isImpersonating(request)`. Skip writes that would be attributed to the viewed user (progress, tracking). |
| Users and accounts | `getUsers()` (user service), `getAuth()` (auth service). Never instantiate the service classes. |

```ts
import type { AuthContext } from '@dashnex/types'

export async function listMyDeals(_request: Request, _params: Record<string, string>, context: AuthContext) {
  const service = await getDeals()

  return service.filterUserDeals(context.user!)
}
```

- `getUser()` and `context.user` hold the raw `users` row, including password hash, salt and one-time codes (`AuthContext` types only `id`, `username` and `roles`). **Never return it to the client or log it.** Return only the fields you need, or the formatted user.
- The user's email is the sign-in `username`; the contact's name and email are on `formatted.contact` (added by `@dashnex/contacts` on `auth.user_format`).
- `getUser()` reads the database on every call; use `context.user` where the route has `roles`.
- The session is read only from the `Authorization` header, never from a cookie: pages rendered on the server don't know who the visitor is ([pages.md](pages.md)), and plain links or `fetch` to a protected route get 401.
- Without a request (schedules, queues) there is no current user; pass the user id along explicitly.
- A person's language for emails and notices: `resolveUserLocale({ user?, email?, request? })` (since `@dashnex/auth` 1.12.0) → their saved language (account `user.locale`, then contact `contact.locale` from `@dashnex/contacts` ≥ 1.10.0, found by email for people without an account), else their browser language only when you pass `request`, else the app's default language. Called with no `user`/`email` it answers for the person making the current request, and in cron/queues returns the default language (since 1.12.2). Pass `request` only when that person made it — never when an admin's action emails someone else. Details: [localization.md](localization.md#which-language-for-texts-with-no-visitor).
- New accounts save the sign-up language only when the app offers it, otherwise `null` (since 1.12.1); the user menu's language choice is saved to `user.locale` and announced as `auth.locale_changed`.

## Current user in the browser

```tsx
'use client'
import { useAuth } from '@dashnex/auth/client'

export function DealsHeader() {
  const { user, isAuthenticated, isLoading } = useAuth()

  if (isLoading || !isAuthenticated) return null

  return <span>{user.contact?.firstName ?? user.username}</span>
}
```

- `useAuth()` returns `{ user, isAuthenticated, isLoading, login, loginWithSecondFactor, register, logout, fetch, refreshToken, … }`. It needs the app-root `AuthProvider` (the app template has it).
- `user` is the formatted user: `{ id, username, roles, isConfirmed, contact?: { firstName, lastName, image?, email } }`. `contact` exists only when `@dashnex/contacts` is installed: always use optional chaining (`user?.contact?.email`).
- Check `isLoading` before trusting `user`: it is typed as always set, but is `null` while loading and when signed out.
- Call your API with the authenticated `fetch` from `useAuth()` or, outside components, `getGlobalAuthFetch()`, wrapped in client services ([ui.md](ui.md#data-fetching)). It adds the token and `Content-Type: application/json`; it doesn't retry after a 401.

## Pages, menus and UI checks

- Pages: `roles` on an `AuthPage` makes the system renderer show `AccessDenied` to users without the role. This gates the UI only; protect the matching API routes with `roles` too. See [pages.md](pages.md).
- Menu items: `roles` on menu items hides them; see [menu.md](menu.md).
- Components: `<RoleGuard roles="admin" mode="any" fallback={<AccessDenied />}>…</RoleGuard>` and `hasRole(user, …)` from `@dashnex/auth/client` hide controls. UX only; the server must enforce.
- Sign-in UI: `ThirdPartyLoginButtons`, `SocialLoginButton`, `useRegistrationProtection` and the password and 2FA blocks are exported from `@dashnex/auth/client`; adding your own OAuth provider (`auth.providers_get`, `auth.provider_meta_get`) is documented in the `@dashnex/auth` README.
- Password rules: `passwordSchema` (the zod schema for a new password) is exported from `@dashnex/auth` only since `@dashnex/auth` 1.15.0; validate passwords on the server. Browser code keeps `getPasswordStrength`, `PASSWORD_RULES` and `STRONG_PASSWORD_LENGTH` from `@dashnex/auth/client` for strength meters and hints.

## Auth events

| Event | Kind | Use |
|-------|------|-----|
| `auth.providers_get`, `auth.provider_meta_get` | collectors | Add a sign-in provider (server; browser). |
| `auth.user_format` | collector | Add fields to `context.user` of the formatted user (contacts adds `contact`). Keep it cheap: it runs on every session check. |
| `auth.after_user_register`, `auth.login`, `auth.confirmed`, `auth.oauth_login`, `auth.after_password_change`, `auth.second_factor_enabled`, `auth.locale_changed` | announcements | React to account events. |
| `auth.locale_resolve` | collector | Answer a person's saved language if your module stores one; ask through `resolveUserLocale()`, never by emitting it. |
| `auth.before_user_register`, `auth.before_password_reset_send`, `auth.before_password_change` | before-hooks | Adjust the context (e.g. email params). A throw is only logged; to refuse a sign-up set `context.refused` (below). |
| `auth.second_factor_providers_get` | collector | Register a 2FA provider ([two-factor.md](two-factor.md)). |

The `user` in these events is the whole database row, password hash included: never log, store or send it. Payloads and minimum versions: [events.md](events.md).

### Refusing a sign-up

Since `@dashnex/auth` 1.13.0 an `auth.before_user_register` listener can refuse a sign-up by setting `context.refused = true` on the `AuthRegistrationContext`. Nothing is created, and the visitor gets the same `"User with this email already exists"` answer as for a taken email, so the reason isn't revealed. OAuth sign-ups go through the same path. Declare `"@dashnex/auth": "^1.13.0"` in `peerDependencies`.

```ts
import type { AuthRegistrationContext } from '@dashnex/auth'

export async function onBeforeUserRegister(context: AuthRegistrationContext) {
  if (await isBlockedEmail(context.user.email)) context.refused = true
}
```

`@dashnex/contacts` uses this to refuse the email of an erased contact.

### Erased and deleted contacts

Since `@dashnex/auth` 1.13.0 auth listens to the contacts removal events. `contacts.contact_delete_check` is refused for a contact whose login account is an owner or admin. On `contacts.contact_deleted` with `mode: 'erase'` the account keeps its id but can never sign in again: its email becomes `erased+<userId>@invalid`, password, codes, roles and language are cleared, sessions and OAuth links end. With `mode: 'delete'` the account is deleted. Without a `mode` (older contacts, or a merge) auth does nothing. Don't treat a user whose email ends in `@invalid` as reachable.

## Checklist

1. Every non-public API route has `roles`; public ones that write or cost money have a rate limit.
2. App routes and pages use `admin` or `user`; module roles are named `<namespace>_<address>:<action>`, declared in `dashnex.json`, and used for External API routes.
3. Guards live in `src/guards/`, catch their own errors, and set `context.response` for non-403 answers.
4. Server code never returns or logs the raw `User` row.
5. UI role checks are backed by route `roles`.
6. Email on the client is read as `user?.contact?.email`.
7. `peerDependencies` include `@dashnex/auth` at the version of every guard or helper used.
