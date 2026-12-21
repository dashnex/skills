# Events

Read before you listen to another module's event, emit your own, or hook the request lifecycle. Covers listener registration, how `emit` behaves, the one rule for what events may be used for, and the platform's public events.

## Contents

- [The rule: collect or announce, never command](#the-rule-collect-or-announce-never-command)
- [Listening](#listening)
- [How emit behaves](#how-emit-behaves)
- [Request lifecycle events](#request-lifecycle-events)
- [Public domain events to listen to](#public-domain-events-to-listen-to)
- [Collector events](#collector-events)
- [Emitting your own events](#emitting-your-own-events)
- [Checklist](#checklist)

## The rule: collect or announce, never command

An event may do exactly one of two things:

1. **Collect data**: the emitter passes a context that other modules fill in (`system.menu_get` → push menu items, `mcp.tools_get` → push tools, `core.route_resolve` → set a route, `auth.user_format` → add fields to the user).
2. **Announce what already happened**, so others can react (`contacts.contact_created`, `inbox.message_received`, `offers.purchase_completed`).

Never use an event to **command** a module or to **ask it for data**:

- No listener that makes your module act on another module's behalf (`acme_blog.newsletter_send` → you send a campaign; `x.charge_customer` → you charge).
- Never emit another module's event to make it act or to get data back from it.

To let others make your module act, or read its data, **export a service** from your server entry and let them import it:

```ts
// your module: src/server.ts
export { getDeals, type DealService } from './services/deal.service.js'

// another module
import { getDeals } from '@acme/crm'
const deal = await (await getDeals()).create({ contactId, title })
```

The platform works this way: `getContacts()` (`@dashnex/contacts`), `getAuth()` and `getSecondFactors()` (`@dashnex/auth`), `getTours()` on the client (`@dashnex/tours`) instead of emitting `tours.*`. Make the caller's dependency an optional peer when the app may not have your module. Reviewers report command events and emitted foreign events as medium findings.

Also: to react to another module, listen to its **domain event**, not to `core.params` / `core.response` on its routes. Route request and response bodies are not a contract; documented event contexts only ever gain fields.

## Listening

Register listeners in the `listeners` array of the module config: `src/server.ts` for server events, `src/client.ts` for browser events. One handler per file in `src/listeners/`, named after the event (`src/listeners/contacts.contact-created.ts`).

```ts
// src/server.ts
import type { ModuleConfig } from '@dashnex/types'
import { onContactCreated } from './listeners/contacts.contact-created.js'
import { onCoreRequest } from './listeners/core.request.js'

export default {
  // name, version, routes, …
  listeners: [
    { event: 'contacts.contact_created', handler: onContactCreated },
    { event: ['core.request', 'core.response'], handler: onCoreRequest, priority: 10 },
    { event: 'core.*', handler: onAnyCoreEvent, priority: -10 },
  ],
} as ModuleConfig
```

```ts
// src/listeners/contacts.contact-created.ts
import type { ContactCreatedContext } from '@dashnex/contacts'

export async function onContactCreated(context: ContactCreatedContext, event: string) {
  if (context.source !== 'optin') return
  // context.contact is the saved row
}
```

| Field | Meaning |
|-------|---------|
| `event` | Event name, an array of names, or a wildcard pattern (`'core.*'` matches `core.request`, `core.params`, …). |
| `handler` | `async (context, eventName) => void`. Mutate `context` to answer; return values are ignored. |
| `priority` | Default `0`. Higher runs first; negative runs after the defaults. |

- Handlers receive the context object, not the `Request`. A handler typed `(request: Request)` is wrong.
- Import context types with `import type` from the emitting package; that adds no runtime dependency.
- Listening to an event of a module the app may not have is safe: the listener never runs. Declare that module as an optional peer and its minimum version (see [module-config.md](module-config.md)).
- Programmatic registration: `getEvents().on(event, handler, priority?, module?)` or `getEvents().register({ event, handler, priority })`. On the client pass `module` (your module key) when the handler renders your UI, so your translations load first. Prefer the `listeners` array.
- `getEvents()` comes from `@dashnex/core` on the server and `@dashnex/core/client` in the browser. Never import a server entry into client code: in browser listeners, components and hooks use `@dashnex/core/client` and `@dashnex/auth/client` (`hasRole`, `getRoles`, `matchesRole`), never `@dashnex/core` or `@dashnex/auth`. One such import, even of a type-safe helper, pulls that package's whole server side (routes, models, Drizzle, Zod) into every page.
- Don't export server-only helpers from `src/client.ts` (a `generateMetadata`, a service call): the browser bundle keeps them and everything they import. Export them from `src/server.ts`, or wrap them so they load when called: `export const helper = async (...args) => (await import('./server-only.js')).helper(...args)`.
- Browser listeners of events that fire only on some pages (an admin contact page, the account page, the editor) can load their code on demand with `lazyListener` from `@dashnex/core/client` (since `@dashnex/core` 1.21.0). The handler and everything it imports, e.g. the components it injects, are fetched the first time the event fires; the emit waits for the fetch, and a failed fetch is retried on the next emit. Which listeners to make lazy:
  - **Lazy** (fire only on some pages): `system.admin_settings_get`, `system.user_account_get`, `contacts.contact_get`, `contacts.contact_merge_get`, `editor.plugins_get`, `editor.nodes_get`, `editor.insert_items_get`, `automations.triggers_get`, `automations.conditions_get`, `automations.actions_get`, `auth.settings_get`.
  - **Eager** (fire on every page, or before the first paint): `system.menu_get`, `system.layouts_get`, `system.scripts_render`, `system.overlays_get`, `core.before_page_load`, `core.after_page_load`, `auth.locale_changed`. Keep the listener eager and make the component it injects lazy instead.
  - **Eager listener, lazy component** for `system.widgets_get` and `system.html_content_hydrate`: the listener only decides which component to show, so push a `lazyComponent(() => import('../components/RecentDeals.js').then((m) => m.RecentDeals))`.
  - Making a whole module lazy: [lazy-modules.md](lazy-modules.md).

  ```ts
  // src/client.ts
  import { lazyListener } from '@dashnex/core/client'

  listeners: [
    { event: 'contacts.contact_get', handler: lazyListener(() => import('./listeners/contacts.contact-get.js').then((m) => m.onContactsContactGet)) },
  ]
  ```

## How emit behaves

```ts
import { getEvents } from '@dashnex/core'

await getEvents().emit('acme_crm.deal_won', context)                       // all listeners
await getEvents().emit('acme_crm.price_resolve', ctx, async (c) => c.price !== undefined) // stop once answered
```

- Listeners run **one after another, each awaited**, in priority order. `emit` resolves when the last one finishes.
- The context is passed by reference: every listener sees what earlier ones changed. The emitter reads the result from the same object.
- `shouldStop(context)` runs after each listener; returning `true` skips the rest.
- **A throwing listener is caught and logged**; the next listener still runs and `emit` does not reject. You cannot abort an operation by throwing in a listener. To deny a request, set `context.response` (see `core.params`).
- **Exception: the emitter passes `{ throwOnError: true }`** (4th argument, since `@dashnex/core` 1.19.0). Then `emit` stops at the first listener that throws and rejects with an `EventListenerError`; the listeners before it have already run, none after it do. Only the emitter chooses this, for a flow that must not go on when a listener failed (e.g. removing a record only after every module has handled its own data). The emitting module's README says which events use it; for those, a listener that throws really does stop the operation, so throw only when your own work failed.

```ts
import { getEvents, EventListenerError, type EmitOptions } from '@dashnex/core'

try {
  await getEvents().emit('acme_crm.deal_removing', { deal: { ...deal } }, undefined, { throwOnError: true } satisfies EmitOptions)
} catch (error) {
  if (error instanceof EventListenerError) {
    // error.event, error.listener (function name, '' if anonymous),
    // error.modules (e.g. ['@acme/invoices']), error.cause (what the listener threw)
  }
  throw error // do not remove the deal
}
await removeDeal(deal.id)
```

  `EventListenerError` and the `EmitOptions` type are exported from `@dashnex/core` and `@dashnex/core/client`. Declare `"@dashnex/core": ">=1.19.0"` in `peerDependencies` when you pass `throwOnError`: older cores ignore the option and keep going.
- `emit` returns nothing. Do not expect a return value from listeners.
- Everything a listener does on a request delays that response. For slow work (outside calls, emails, AI), hand it to `waitUntil(promise)` from `@dashnex/core` or `context.waitUntil` (since `@dashnex/core` 1.11.0; about 30 s after the response) or to a queue ([queues.md](queues.md), [best-practices.md](best-practices.md)). Rate-limit work with an outside cost on public entry points ([abuse-protection.md](abuse-protection.md)).

## Request lifecycle events

For every request a route handles, the router emits these server events with one shared `CoreContext` (`@dashnex/types`): `{ request, route?, params?, response?, error?, waitUntil? }`.

| Order | Event | Context at that point | Use it to |
|-------|-------|----------------------|-----------|
| 1 | `core.request` | `request` | Short-circuit: set `context.response` and the route is never resolved (later `core.request` listeners are skipped). |
| 2 | `core.route_resolve` | `RouteResolveContext` from `@dashnex/core`: `request`, `path`, `method` (lower case) | Only when no registered route matches. Set `context.route = { path, methods, roles, handler }` to claim the address; first listener to set it wins. Runs for **every** app page: answer from memory, return early for paths you don't own. Since `@dashnex/core` 1.12.0. See [routes.md](routes.md). |
| 3 | `core.route` | `request`, `route` | Inspect the matched route. Unmatched requests answer 404 after it. |
| 4 | `core.params` | `request`, `route`, `params` | Access checks. `@dashnex/auth` enforces `roles` and `guards` here (priority 100). Setting `context.response` skips the handler. |
| 5 | (handler) | | `handler(request, params, context)`; its return value becomes `context.response`. |
| 5a | `core.error` | `error` set | Only when the handler throws. Core (priority 100) maps `HttpError`, zod and D1 errors to JSON; set `context.response` to override. |
| 6 | `core.response` | `response` set | Core (priority 100) wraps plain return values into `{ success, data }`; CORS headers at 99. Post-process headers here. |

Page requests that no route claims go to the app's pages and get none of these events. `core.request` and friends are infrastructure hooks: don't parse other modules' request or response bodies in them.

Server event `core.page_resolve` (`PageResolveContext`, since `@dashnex/core` 1.20.0) runs for every page request so a module can claim, enrich, withdraw or defer a page: see [pages.md](pages.md#server-rendered-pages).

Client page events (browser, `client.ts`): `core.before_page_load` / `core.after_page_load` (core `Page` component) and `system.before_page_load` / `system.after_page_load` (`@dashnex/system` `AuthPage`; unset `context.page` to answer 404). See [pages.md](pages.md). Language switch: `auth.locale_changed` with `{ locale }` on the client since `@dashnex/core` 1.17.0 (`core.locale_changed` before that, now removed); on the server `@dashnex/auth` emits it with `{ user, locale, previous }` since 1.12.0.

## Public domain events to listen to

Server events that announce what happened. Context types are exported by the emitting package. Fields are only ever added. Declare the minimum version in `peerDependencies` (optional peer when the app may not have the module).

| Event | Context type | Payload | Minimum version |
|-------|--------------|---------|-----------------|
| `contacts.contact_created` | `ContactCreatedContext` | `{ contact, source?, formId? }`; `source`: `'optin' \| 'import' \| 'manual' \| 'api' \| 'mcp' \| 'registration'` or a module's own value | `@dashnex/contacts` 1.0; `source`/`formId` 1.9.0 |
| `contacts.contact_updated` | `ContactContext` | `{ contact }` | `@dashnex/contacts` 1.0 |
| `contacts.contact_delete_check` | `ContactDeleteCheckContext` | `{ mode: 'erase' \| 'delete', contact, blocker: { module, message } \| null }`. Asked before a contact is erased or deleted; set `blocker` to refuse. See [Erased, deleted and merged contacts](#erased-deleted-and-merged-contacts) | `@dashnex/contacts` 1.11.0 |
| `contacts.contact_deleted` | `ContactDeletedContext` | `{ contact, mode: 'erase' \| 'delete', user: ContactAccount \| null }`; `contact` is the full row, `user` the linked login account as it was, without secrets. Sent **before** contacts changes its own row: remove or scrub your data, throw if you can't. No longer sent for a merge | `@dashnex/contacts` 1.0; `mode`, full row, merge change 1.11.0; `user` 1.13.0 |
| `contacts.contact_merge_check` | `ContactMergeCheckContext` | `{ source, target, blocker }`. Asked before a merge removes `source`; set `blocker` to refuse | `@dashnex/contacts` 1.11.0 |
| `contacts.contact_merged` | `ContactMergedContext` | `{ source, target }`, sent while both rows exist: move your rows from `source.id` to `target.id`, throw if you can't | `@dashnex/contacts` 1.11.0 |
| `contacts.tag_created` / `tag_updated` / `tag_deleted` | `TagContext` | `{ tag }` (`tag_deleted`: may hold only `id`) | `@dashnex/contacts` 1.0 |
| `contacts.tag_added` / `tag_removed` | `ContactTagContext` | `{ contact, tags }` | `@dashnex/contacts` 1.0 |
| `contacts.optin_submitted` | `OptinSubmittedContext` | `{ form: { id, name, tags, redirectUrl }, contact, isNewContact, submitted: { email, phone?, firstName?, lastName?, customFields } }`. Only accepted submissions; after the response on core ≥ 1.11.0 | `@dashnex/contacts` 1.9.0 |
| `inbox.message_received` | `InboxMessageReceivedContext` | `{ inbox, message, thread, from }`. After routing and blocked-sender filtering: use it instead of `emails.email_received` plus your own list of addresses | `@dashnex/inbox` 1.0 |
| `inbox.message_sent` | `InboxMessageSentContext` | `{ inbox, message, thread, to }` | `@dashnex/inbox` 1.0 |
| `inbox.message_spam` | `InboxMessageSpamContext` | `{ inbox, message, from }` (sender blocked) | `@dashnex/inbox` 1.0 |
| `inbox.message_bounced` | `InboxMessageBouncedContext` | `{ inbox, message, error }` | `@dashnex/inbox` 1.0 |
| `inbox.contact_messages_deleted` | `InboxContactMessagesDeletedContext` | `{ mode: 'erase' \| 'delete', contactId, messages }`. After the inbox deleted every message to or from an erased or deleted contact (`messages`: the `inbox_message_meta` rows as they were) | `@dashnex/inbox` 1.3.0 |
| `inbox.contact_messages_moved` | `InboxContactMessagesMovedContext` | `{ sourceId, targetId, messages }` (`messages`: a count). After a merge re-linked inbox messages from `sourceId` to `targetId` | `@dashnex/inbox` 1.3.0 |
| `instrachat.message_received` | `InstrachatMessageReceivedContext` | `{ conversation, message }`; visitor messages only (chat, widget, email), never AI or operator replies. After the response | `@dashnex/instrachat` 1.3.1 (needs core ≥ 1.11.0) |
| `instrachat.conversation_escalated` | `InstrachatConversationEscalatedContext` | `{ conversation, source: 'visitor' \| 'direct' \| 'ai', lastVisitorMessage \| null }`. After the response | `@dashnex/instrachat` 1.3.1 |
| `instrachat.contact_data_removed` | `InstrachatContactDataRemovedContext` | `{ mode: 'erase' \| 'delete', contactId, conversations }` (`conversations`: the rows as they were, with name and email; erase keeps them anonymised under the same `conversation_id`, delete removed them). After InstraCHAT anonymised (erase) or deleted (delete) a removed contact's chats | `@dashnex/instrachat` 1.5.0 |
| `instrachat.contact_data_moved` | `InstrachatContactDataMovedContext` | `{ sourceId, targetId, conversations }` (`conversations`: a count). After a merge re-linked conversations from `sourceId` to `targetId` | `@dashnex/instrachat` 1.5.0 |
| `offers.purchase_completed` | `PurchaseCompletedContext` | `{ purchase, contact, offerId, payment, raw? }` | `@dashnex/offers` 1.x |
| `offers.purchase_refunded` | `PurchaseRefundedContext` | `{ purchase, contact, payment, reason, refundType, refundedItems, amount, raw? }` | `@dashnex/offers` 1.x |
| `offers.payment_failed` | `PaymentFailedContext` | `{ purchase, contact, subscription, errorCode?, errorMessage?, chargeTry, raw? }` | `@dashnex/offers` 1.x |
| `offers.subscription_created` / `_renewed` / `_cancelled` / `_completed` / `_past_due` / `_upcoming_charge` | `Subscription…Context` | `{ subscription, contact, purchase, … }`; `_cancelled` adds `reason` | `@dashnex/offers` 1.x |
| `offers.subscription_updated` / `_cancel_scheduled` / `_cancel_undone` | `Subscription…Context` | pause/resume/reactivate (`change`, `previousStatus`); scheduled end (`endsAt`, `keepEntitlements`, `reason`); withdrawn (`previousEndsAt`) | `@dashnex/offers` 1.12.0 |
| `offers.offer_created` / `_updated`, `offers.checkout_created` / `_updated`, `offers.dispute_opened`, `offers.subscription_items_changed` | see `@dashnex/offers` README | | `@dashnex/offers` 1.x |
| `offers.contact_data_erased` | `ContactDataErasedContext` | `{ contactId, purchases, payments }`. After offers erased an erased contact's billing and shipping details (rows as they are now) | `@dashnex/offers` 1.17.0 |
| `offers.contact_records_deleted` | `ContactRecordsDeletedContext` | `{ contactId, purchases, subscriptions, payments, invoices, couponUses }`. After offers deleted a deleted contact's rows (`mode: 'delete'` only; rows as they were) | `@dashnex/offers` 1.17.0 |
| `offers.records_moved` | `RecordsMovedContext` | `{ from, to, purchases, subscriptions, payments, invoices, couponUses, droppedCouponUses }` (ids; `droppedCouponUses` are rows). After a merge moved offers rows from `from` to `to` | `@dashnex/offers` 1.17.0 |
| `products.entitlement_changed` | `EntitlementChangedContext` | `{ reason: 'granted' \| 'revoked' \| 'restored' \| 'updated' \| 'reset', contact, product, entitlement, … }` | `@dashnex/products` 1.2.0 |
| `products.entitlement_activated` / `_deactivated` / `_quota_warning` / `_quota_exceeded` / `_quota_reset` | `Entitlement…Context` | activation created/released; usage ≥ 80 % / 100 %; quota reset (emitted by offers) | `@dashnex/products` 1.0.5 |
| `products.product_created` / `_updated` | | `{ product }` | `@dashnex/products` 1.1.0 |
| `products.contact_entitlements_deleted` | `ContactEntitlementsDeletedContext` | `{ contactId, entitlements, activations }`. After products deleted a deleted contact's entitlements and activations (`mode: 'delete'` only; rows as they were) | `@dashnex/products` 1.6.0 |
| `products.entitlements_moved` | `EntitlementsMovedContext` | `{ from, to, entitlements, activations }` (ids). After a merge moved entitlements and activations from `from` to `to` | `@dashnex/products` 1.6.0 |
| `tracking.contact_data_removed` | `TrackingContactDataRemovedContext` | `{ mode: 'erase' \| 'delete', contactId, visitors, events }` (`visitors`: the visitor rows as they were, with `gaClientId` and `fbp`; `events`: a count). After tracking anonymised (erase) or deleted (delete) a removed contact's analytics | `@dashnex/tracking` 0.1.52 |
| `tracking.contact_data_moved` | `TrackingContactDataMovedContext` | `{ sourceId, targetId, visitors, events }` (counts). After a merge moved tracking's visitors and events from `sourceId` to `targetId` | `@dashnex/tracking` 0.1.52 |
| `auth.after_user_register` | `AuthRegistrationContext` | `{ user, firstName, lastName, image?, oauthProviderId? }` | `@dashnex/auth` 1.0 |
| `auth.login` / `auth.confirmed` | | `{ user }` | `@dashnex/auth` 1.0 |
| `auth.oauth_login` | `OAuthLoginContext` | `{ user, oauthUser, provider }` | `@dashnex/auth` 1.0 |
| `auth.after_password_change` | | `{ user, created }` (`created`: the user had no password before) | `@dashnex/auth` 1.0 |
| `auth.second_factor_enabled` | `SecondFactorEnabledContext` | `{ user, providerId, destination, destinationType }` | `@dashnex/auth` 1.10.10 |
| `auth.locale_changed` | `AuthLocaleChangedContext` | `{ user, locale, previous }` after a user's choice is saved to their account. The browser event of the same name (core ≥ 1.17.0) has only `{ locale }`: return early when `context.user` is missing. `@dashnex/contacts` ≥ 1.10.0 copies it to the contact | `@dashnex/auth` 1.12.0 |
| `emails.email_received` | `EmailReceivedContext` | `{ email, stopProcessing }`. Raw inbound mail before inbox routing; prefer `inbox.message_received` | `@dashnex/emails` |
| `emails.contact_data_removed` | `ContactDataRemovedContext` | `{ contact, mode: 'erase' \| 'delete', emailIds, suppressions, enrollments }`. After emails scrubbed a removed contact's email log (`emailIds`: the anonymised log rows, ids only) and cleared (erase) or deleted (delete) their suppressions and automation enrollments | `@dashnex/emails` 1.10.0 |
| `emails.contact_data_moved` | `ContactDataMovedContext` | `{ source, target, emailIds, suppressions, enrollments }`. After a merge moved emails' rows from `source` to `target`; rows as they are after the move | `@dashnex/emails` 1.10.0 |

`raw` on offers events is the verified payment-processor payload: read-only, shared by all listeners. Contacts in `contacts.*` contexts carry `locale` (`string | null`, a language the app offers) since `@dashnex/contacts` 1.10.0. Full field lists: each module's README.

### Erased, deleted and merged contacts

Since `@dashnex/contacts` 1.11.0 a contact is removed in one of two ways. **Erase** (a person's deletion request, the default in the admin UI) keeps the row and its id, so orders and invoices still point at it, but removes the personal data: the email becomes `erased+<id>@invalid` and `contact.status` becomes `'erased'` or `'banned'`. **Delete** removes the row for good (test and spam contacts). Erased contacts are left out of lists unless asked for. Every module that keeps data about a contact handles the removal events:

1. **`contacts.contact_delete_check`** `{ mode, contact, blocker }`: refuse when you must keep the contact (for example an active subscription). Set `context.blocker = { module: '<your package name>', message }` with a translated message the admin will see. The first refusal stops the event; a check that throws counts as a refusal.
2. **`contacts.contact_deleted`** `{ contact, mode }`: `mode: 'erase'` → remove the personal data you keep about the person, keeping only what the law requires (such as invoices); `mode: 'delete'` → delete your rows. `contact` is the full row, email and phone included, so older rows stored by address can still be found.
   - **`user`** (since `@dashnex/contacts` 1.13.0) is the linked login account, the `users` row `contact.user` points to, as it was when the event started: type `ContactAccount`, the auth `User` without `password`, `salt`, `code`, `codeExpiresAt` and `otp`. It is `null` when the contact has no account or it is already gone. `contact.user` stays the plain id. Read the account from `ctx.user`, not from `users`: `@dashnex/auth` deletes (`delete`) or blanks (`erase`) that row in its own listener, which may run before yours.
   - Contacts emits it with `{ throwOnError: true }` ([How emit behaves](#how-emit-behaves)). **If you can't finish, throw**: the event stops, contacts leaves its own row as it was, and the admin sees your module's name and the error. Never swallow the error.
   - Listeners before yours may already have run, and a retry sends the event again to every module (for an erase, with the already-erased row). Make your change in **one D1 batch** and make the listener **idempotent**.
3. **Merge** has the same pair: `contacts.contact_merge_check` (refuse) and `contacts.contact_merged` `{ source, target }` (move your rows from `source.id` to `target.id`; throw if you can't). The source row is deleted only after every listener succeeded. Merge no longer sends `contacts.contact_deleted`.

`@dashnex/emails` ≥ 1.10.0 handles both events for its own data (email log, suppressions, automation enrollments), never refuses, and then emits `emails.contact_data_removed` / `emails.contact_data_moved`: listen to those, not to the contacts events, when you need emails' rows to be already scrubbed or moved.

`@dashnex/inbox` ≥ 1.3.0 handles both events at listener priority 10 (before `@dashnex/emails`) and never refuses. Erase and delete do the same thing: every message to or from the person is deleted the way an admin deletes one (bodies are stored encrypted and can't be scrubbed), found by `linked_contact_id` or, for messages never linked, by the contact's original email; threads shared with other people keep their other mail, and the person's inbox address-book entries go too. Blocked senders are kept. A merge re-links messages to the target. It then emits `inbox.contact_messages_deleted` or `inbox.contact_messages_moved`, each only when something changed. Without a `mode` (contacts before 1.11.0) it does nothing.

`@dashnex/products` ≥ 1.6.0 handles both events for entitlements and activations at listener priority 10 (before `@dashnex/offers`): `mode: 'delete'` deletes them and emits `products.contact_entitlements_deleted`; `mode: 'erase'` leaves them in place (they hold no personal data and stay with the kept row); a merge moves them to the target and emits `products.entitlements_moved`. It never refuses; both events are emitted only when something changed.

`@dashnex/offers` ≥ 1.17.0 (requires contacts ≥ 1.11.0) handles all three. `erase` is refused while a subscription is `active`, `past_due` or `paused` or runs to a future end date, a purchase is `disputed`, or a `pending` purchase is under 24 hours old; once allowed it clears billing and shipping details but keeps every row and the invoices' buyer details. `delete` is refused while the contact has any purchase, subscription, payment or invoice. A merge moves all purchases, subscriptions, payments, invoices and coupon uses to the target. It then emits `offers.contact_data_erased`, `offers.contact_records_deleted` or `offers.records_moved`, each only when something changed. Its tables no longer have a foreign key to `contacts`.

`@dashnex/tracking` ≥ 0.1.52 handles both events and never refuses. `mode: 'erase'` anonymises the analytics and keeps them for reports: each of the person's devices gets a new visitor id, and visitors, sessions and events lose the contact link, IP, user agent, precise location, ad and click ids and full URLs (counts, dates, page paths, `utm_*`, referrer host and revenue stay). `mode: 'delete'` deletes the person's visitors, sessions and events and their delivery log. A merge moves visitors and events to the target. It then emits `tracking.contact_data_removed` or `tracking.contact_data_moved` (names exported as `TRACKING_CONTACT_EVENTS`), each only when something changed; events already forwarded to ad and analytics platforms are not recalled, so use the GA client ids and `fbp` in `visitors` to ask those platforms to forget the person. Without a `mode` (contacts before 1.11.0) it does nothing.

`@dashnex/instrachat` ≥ 1.5.0 handles all three. `contacts.contact_delete_check` is refused (fail closed if the check throws) when the contact's login account **owns** InstraCHAT agents, knowledge sources or Q&A; chat visitors are never refused. Chats are found by `contact_id` and by the ids the visitor chats under (login account id, contact id for signed widget users, `email-<address>` for the email agent) and, for conversations never linked, by the contact's original email. `mode: 'erase'` anonymises the conversations and keeps them for agent statistics: one random `erased-…` id replaces the person's ids, name, email, contact link, visited pages and summaries are cleared, every message's text is emptied (roles, confidence and response times stay), open or escalated conversations are ended, and attachments (R2 files first), AI user summaries and memory, usage counters, read markers and the email agent's pending messages and verified address are deleted. `mode: 'delete'` deletes all of it, conversations, messages and votes included. A merge moves conversations and the signed widget user's rows to the target. It then emits `instrachat.contact_data_removed` or `instrachat.contact_data_moved` (names in `INSTRACHAT_EVENTS`), each only when something was found. Without a `mode` (contacts before 1.11.0) it does nothing.

`@dashnex/oauth2-server` ≥ 1.9.0 handles `contacts.contact_deleted` (erase and delete alike) for a contact with a linked login account and never refuses: it revokes all of the account's authorization codes and tokens, emits `oauth2.grant_revoked` `{ userId, clientId, clientPublicId, failed }` for each connected app, then removes the account's grants. Close sessions your module issued itself (for example through `oauth2.before_token_issued`) in an idempotent `oauth2.grant_revoked` listener; catch your own errors and set `ctx.failed = true` when you can't finish, which stops the contact removal so the admin can retry. Tokens of an account that is gone or erased are refused even if they were never revoked: the token endpoint answers `invalid_grant`, and `sessionOrScopeGuard` and `/api/oauth/userinfo` answer 401.

Store `contact_id` on your rows and find them by id. Don't rely on `ON DELETE CASCADE` to the `contacts` table: an erase deletes nothing, and a cascade on delete removes your rows before you hear about it.

```ts
import type { ContactDeleteCheckContext, ContactDeletedContext, ContactMergedContext } from '@dashnex/contacts'

listeners: [
  { event: 'contacts.contact_delete_check', handler: async (ctx: ContactDeleteCheckContext) => {
    if (ctx.mode === 'erase' && await hasOpenDeal(ctx.contact.id)) {
      const t = await getTranslations('@acme/crm')
      ctx.blocker = { module: '@acme/crm', message: t('erase.openDeal') }
    }
  } },
  { event: 'contacts.contact_deleted', handler: async (ctx: ContactDeletedContext) => {
    if (ctx.mode === 'erase') await scrubDealNotes(ctx.contact.id) // one db.batch, idempotent
    else await deleteDeals(ctx.contact.id)
    if (ctx.user) await forgetAccount(ctx.user.id) // ctx.user: the login account as it was (contacts ≥ 1.13.0)
  } },
  { event: 'contacts.contact_merged', handler: async (ctx: ContactMergedContext) => {
    await moveDeals(ctx.source.id, ctx.target.id)
  } },
]
```

Declare `"@dashnex/contacts": ">=1.11.0"` in `peerDependencies` (`">=1.13.0"` when you read `ctx.user`; optional peer when the app may not have contacts). To check whether an email or phone belonged to an erased contact without storing it, call `erasedLookup({ email?, phone? })` or `isErasedEmail(email)` on `getContacts()`. `@dashnex/auth` ≥ 1.13.0 already refuses to remove owners and admins and locks out the erased person's account ([auth.md](auth.md#erased-and-deleted-contacts)).

## Collector events

Events that ask modules to contribute. Push into the context array or set the field; nothing else.

| Event | Side | Contribute | Details |
|-------|------|-----------|---------|
| `system.menu_get`, `core.menu_get` | client | Menu items | [menu.md](menu.md) |
| `system.layouts_get`, `system.widgets_get`, `core.widgets_get`, `system.user_account_get`, `system.admin_settings_get`, `system.scripts_render`, `system.metadata_load` | client | Layouts, widgets, account tabs, settings blocks, scripts, metadata | [pages.md](pages.md), [ui.md](ui.md) |
| `system.sitemap_get` | server | Sitemap entries for database-backed pages | [pages.md](pages.md) |
| `system.initial_options_get` | server | Keys of public options your browser code reads on every page load: push into `context.keys` (`InitialOptionsGetContext` from `@dashnex/system`) and they arrive with the page instead of through `/api/options`. Emitted by the server `AuthPage` on each page render. Since `@dashnex/system` 1.21.0 | [bindings.md](bindings.md#options-sent-with-the-page) |
| `core.route_resolve` | server | A route for an address unknown at build time | [routes.md](routes.md) |
| `mcp.tools_get`, `mcp.resources_get`, `mcp.prompts_get` | server | MCP tools, resources, prompts | [mcp.md](mcp.md) |
| `api.routes_get` | server | External API endpoints | [external-api.md](external-api.md) |
| `automations.triggers_get`, `automations.conditions_get`, `automations.actions_get` | server + client | Automation building blocks | [automations.md](automations.md) |
| `emails.templates_get`, `core.email_layouts_get`, `core.before_email_render`, `core.before_send_transactional`, `core.liquid_plugins_get` | server | Email templates, layouts, render params | `@dashnex/core` / `@dashnex/emails` READMEs |
| `auth.user_format` | server | Extra fields on the formatted user (`contacts` adds `user.contact`) | [auth.md](auth.md) |
| `auth.second_factor_providers_get` | server | A 2FA provider | [two-factor.md](two-factor.md) |
| `auth.providers_get` (server), `auth.provider_meta_get` (client) | both | OAuth sign-in providers | `@dashnex/auth` README |
| `auth.locale_resolve` | server | A person's saved language: context `{ user?, email?, request?, locale? }`; set `locale` only if still empty (first wins). Auth answers from `user.locale`, `@dashnex/contacts` ≥ 1.10.0 from `contact.locale`. Since `@dashnex/auth` 1.12.0. To **ask**, call `resolveUserLocale()` from `@dashnex/auth` — never emit it yourself | [localization.md](localization.md#which-language-for-texts-with-no-visitor) |
| `offers.dynamic_price_resolve` | server | The lines and total of an order paid through a **Dynamic pricing** offer's checkout (one-time offers): answer only for your own checkout IDs, set `context.result` (`reference`, `lines`, optional `email`, `billingDetails`, `shipTo`, `adminPath`) or `context.error`; the first valid answer stops the event. Runs on page load (`phase: 'display'`) and every payment (`'charge'`). Type `DynamicPriceResolveContext`. Since `@dashnex/offers` 1.15.0 | `@dashnex/offers` README, "Dynamic pricing for module checkouts" |
| `contacts.contact_get` | client | Blocks on the contact page | `@dashnex/contacts` README |

## Emitting your own events

Emit an event when something happened in your module that others may want to react to, or when you collect contributions.

```ts
// src/types/events.ts
import type { Deal } from '../models/deal.model.js'

export const CRM_EVENTS = {
  DEAL_WON: 'acme_crm.deal_won',
} as const

export interface DealWonContext {
  deal: Deal
  wonBy: string | null
}
```

```ts
// src/services/deal.service.ts
import { getEvents, waitUntil } from '@dashnex/core'
import { CRM_EVENTS, type DealWonContext } from '../types/events.js'

export async function markWon(id: string, userId: string | null) {
  const deal = await saveWon(id)                                   // 1. save first
  const context: DealWonContext = { deal: { ...deal }, wonBy: userId } // 2. pass a copy
  waitUntil(getEvents().emit(CRM_EVENTS.DEAL_WON, context))        // 3. after the response
  return deal
}
```

- Name: `<namespace>.<what_happened>` in the past tense (`acme_crm.deal_won`); collectors end in `_get` or `_resolve`. Use your module's namespace, never another module's prefix (`core.`, `system.`, `contacts.`, …).
- Emit after the data is saved, never before or inside a half-finished operation. The one exception is an announcement that lets other modules clean up their own data before you remove yours: await it with `{ throwOnError: true }` (see [How emit behaves](#how-emit-behaves)), remove only when it resolves, and say so in the README.
- Announcements: pass copies of your entities, so listeners can't change your state; emit through `waitUntil` so listeners never slow the response (declare `"@dashnex/core": ">=1.11.0"`). Collectors: await `emit` and read the context afterwards.
- Export the name constants and context types from the server entry; list every event (name, when, payload, minimum version) in the README. See [../../dashnex-module/references/readme.md](../../dashnex-module/references/readme.md).
- The context is a public contract: add fields, never rename or remove them.
- Inside a Durable Object (agents) module events are not wired; emit from the worker side after the call, as `@dashnex/instrachat` does.

## Checklist

1. Every event is a collector or a past-tense announcement; no listener lets another module command yours; you never emit another module's event.
2. Cross-module calls and reads go through exported services; foreign tables and routes are not touched.
3. Listeners are cheap; slow or outside work goes to `waitUntil` or a queue; public entry points are rate-limited.
4. Denials set `context.response` instead of throwing. Listeners throw only for their own failures, and that stops the flow only where the emitter passes `throwOnError`.
5. Emitted events: namespaced, saved-then-emitted, copies, exported types, documented in the README.
6. `peerDependencies` cover the minimum version of every event you listen to.
