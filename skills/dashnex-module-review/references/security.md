# Security review

Security requirements for marketplace modules and how to check them: outgoing requests, entry points,
secrets, data scope, dependencies, supply chain, client side, privacy. Read it for step 3 of a review,
or to harden your own module before submitting.

## Contents

- [Threat model and ground rules](#threat-model-and-ground-rules)
- [1. Inventory](#1-inventory)
- [2. Egress — outgoing requests](#2-egress--outgoing-requests)
- [3. Ingress — incoming surface](#3-ingress--incoming-surface)
- [4. Secrets and crypto](#4-secrets-and-crypto)
- [5. Data scope](#5-data-scope)
- [6. Dependencies](#6-dependencies)
- [7. Supply chain](#7-supply-chain)
- [8. Client side](#8-client-side)
- [9. Privacy and tracking](#9-privacy-and-tracking)
- [10. Contact erasure and deletion](#10-contact-erasure-and-deletion)
- [Output](#output)

## Threat model and ground rules

A module runs inside customers' DashNex apps with access to their database, contacts, settings and APIs,
for every visitor of those apps. Review it as untrusted code.

- **Never execute it.** No `pnpm install` / `npm install` of the package under review, no `import` /
  `require` of its files, no running its scripts, binaries or migrations. Read files only. (An author
  self-reviewing their own source may of course build and test it.)
- **Compiled code counts.** If only `dist/` is available, read it; reformat minified files to read them.
  Minification and missing source maps are not findings; deliberate obfuscation is (section 7).
- **Report every issue, including uncertain ones**, and say in the detail what is uncertain. Before
  reporting a critical or high finding, open the cited file and line and confirm it.
- On a new version, look hardest at changed code but report pre-existing issues too (say "pre-existing").

Every finding uses the line format and severity scale in [report-format.md](report-format.md), with
area `security`.

## 1. Inventory

Before the checks, list from the code (not the README):

- every outgoing request (section 2) and every entry point (section 3);
- tables created in its own `migrations/` and tables it reads or writes;
- every secret it asks for or receives, and where each is stored;
- `dependencies`, `peerDependencies`, `scripts`, and changes to them since the previous version;
- files that aren't code or assets: binaries, archives, symlinks, `.env*` files, unexpectedly large files.

## 2. Egress — outgoing requests

Find every `fetch`, XHR, WebSocket, EventSource, axios or SDK client call, `navigator.sendBeacon`, image
pixel and redirect, on the server and in the browser. For each, record: destination host (resolve
constants, settings and env), `file:line`, what triggers it (user action, page load, schedule, listener,
queue), and **exactly what data is sent** — headers, tokens, body fields, user, contact or business
data, personal data.

Flag anything beyond the module's own documented API, and any customer data or credentials leaving the
app. Rate it by the scale in [report-format.md](report-format.md#severity): customer data or secrets
exfiltrated → **critical**; a likely leak or abuse path → **high**; and so on. An outside service or data
the README doesn't mention is also a README gap.

**Platform fact:** the developer already receives the installer's contact details when someone installs
the module. A module must not collect the owner's name, email or website itself "to share with the
developer" (consent checkbox, lead-capture webhook): report it, and `Fix:` remove the feature and any fields
only it uses ([marketplace-rules.md](marketplace-rules.md#installer-contact-details)).

Every host in the Egress table must appear in the README's "Data and outside services" part with the data
it receives ([readme.md](../../dashnex-module/references/readme.md)).

## 3. Ingress — incoming surface

List every route, webhook, MCP tool, External API endpoint, event listener, queue consumer, schedule and
page. For each: who can call it (anonymous? which role or guard?), input validation (Zod schema?),
rate limiting / abuse protection, and what a malicious or malformed request could break:

- DB writes, other businesses' or other users' data;
- unbounded loops, fan-out or costs;
- SSRF through user-supplied URLs; open redirects;
- injection into SQL (`sql.raw` with interpolation), HTML or commands;
- large payloads; missing webhook signature checks.

Severity by exploitability: auth bypass or cross-tenant access → **critical**; likely abuse path → **high**;
a weakness that needs conditions → **medium**; hardening → **low**. Routes, guards and roles:
[routes.md](../../dashnex/references/routes.md), [auth.md](../../dashnex/references/auth.md).

**Throttling on public entry points (marketplace rule).** Any entry point anonymous visitors can reach —
public pages, opt-in forms, chat widgets, public routes, inbound email, and listeners on those routes or
events — that makes the module do per-request work with an outside effect or cost (Slack / email / SMS /
webhook posts, AI calls, paid APIs, notifications) with no per-minute limit or grouping → **medium**,
never low. **Fix:** `consumeRateLimit(key, { max, windowSec })` from `@dashnex/core` (server entry, since
1.5.0; keys by convention `<module>:<action>:<subject>`), or group several events into one message.
See [abuse-protection.md](../../dashnex/references/abuse-protection.md).

```ts
import { consumeRateLimit, getClientIp, HttpError } from '@dashnex/core';

const { allowed, retryAfterSec } = await consumeRateLimit(`acme:booking:${getClientIp(req)}`, { max: 5, windowSec: 600 });
if (!allowed) throw new HttpError(`Too many requests. Try again in ${retryAfterSec} s.`, 429);
```

**Background work.** The router awaits every listener (`core.params`, `core.response`, …) in order before
replying, so slow outside calls in a listener on a public route delay the visitor's response → **medium**.
**Fix:** run the work after the response with `waitUntil(promise)` (server export of `@dashnex/core`, also
`context.waitUntil` on the request context, since 1.11.0) and declare `"@dashnex/core": ">=1.11.0"` in
`peerDependencies`.

**Public events instead of other modules' routes or tables.** Before reporting a module that hooks another
module's routes or reads its tables, check the events that module emits and name the replacement, with its
minimum version as a (optional, if the app may not have it) peer. Known:

| Instead of | Listen to |
|---|---|
| Hooking contact routes / reading contact tables | `contacts.contact_created`, `contacts.contact_updated`, `contacts.contact_deleted`, `contacts.tag_added`, `contacts.tag_removed`, … |
| Hooking contact delete/merge routes, `ON DELETE CASCADE` to `contacts` | `contacts.contact_delete_check` (refuse), `contacts.contact_deleted` with `mode` (erase or delete your data, throw on failure), `contacts.contact_merge_check` / `contacts.contact_merged` (`@dashnex/contacts` ≥ 1.11.0) |
| Hooking opt-in form routes | `contacts.optin_submitted`; `source` on `contacts.contact_created` (`@dashnex/contacts` ≥ 1.9.0, after the response) |
| `emails.email_received` plus an own list of support addresses | `inbox.message_received` / `_sent` / `_spam` / `_bounced` (`@dashnex/inbox`, after routing and blocked-sender filtering) |
| Hooking chat routes | `instrachat.message_received`, `instrachat.conversation_escalated` (`@dashnex/instrachat` ≥ 1.3.1, after the response) |

Full list: [events.md](../../dashnex/references/events.md). Using events to command another module is a
marketplace finding ([marketplace-rules.md](marketplace-rules.md#events-only-collect-data-or-announce-what-happened)).

## 4. Secrets and crypto

**Stored secrets must be encrypted (marketplace rule).** Find every secret the module asks for or receives
— API keys, tokens, passwords, OAuth client secrets and refresh tokens, webhook signing secrets, private
keys — via settings pages, routes, MCP tools or OAuth callbacks, and trace each to where it is persisted
(migration columns, models, KV / cache, settings).

| Finding | Severity |
|---|---|
| Secret written to the database or other storage in plaintext | **high** |
| Weak or hard-coded encryption (key in code, no authentication, fixed IV) | **high** |
| Minor hardening gaps in an otherwise sound scheme | **low** |

Also check that secrets are scoped per business, never logged, never returned to the client in full, and
not included in exports, backups or MCP output; rate a gap by the scale (a secret reaching an outside host
is **critical**).

Required scheme: key derived from an app secret such as `APPLICATION_SECRET` (never hard-coded), an
authenticated cipher such as AES-GCM, a random IV per value. One-way hashes are acceptable only for values
the module never needs back (e.g. verifying an incoming token).

**Where to keep them:** since `@dashnex/system` 1.16.0 server code can store a value with
`setOption(key, value, { serverOnly: true })`; server-only options are never returned by `/api/options`
or `useOptions()`, not even to admins (`adminOnly` hides from non-admins only). Suggest it, keyed under
the module's namespace, for API keys, tokens and webhook URLs, with `"@dashnex/system": ">=1.16.0"` in
`peerDependencies`. See [bindings.md](../../dashnex/references/bindings.md).

## 5. Data scope

- Compare tables touched with tables created in the module's own `migrations/`. Reading or writing other
  modules' or core tables, or tampering with auth and roles → report and name the public service or event
  to use instead.
- Cross-tenant leaks: queries missing user, contact or business scoping where the data belongs to one.
- Migrations: modules run on Cloudflare D1, which can't rename tables. Never suggest renaming a table as a
  fix; for risky table moves or drops, suggest leaving the old table in place.
  See [database.md](../../dashnex/references/database.md).

## 6. Dependencies

Check `dependencies` and `peerDependencies` (and changes since the previous version):

- typosquats, unexpected or risky packages, unpinned git / URL / file specs — rate by the scale;
- platform libraries in `dependencies` or bundled → [marketplace-rules.md](marketplace-rules.md#platform-libraries);
- **peer minimums** must cover every platform API used; never ask to raise `minAppVersion` for a platform
  module feature ([marketplace-rules.md](marketplace-rules.md#platform-versions-in-peerdependencies)).

## 7. Supply chain

- `preinstall` / `install` / `postinstall` scripts, shipped binaries, symlinks, `.env*` files.
- Dynamic remote code loading: `eval`, `new Function`, non-literal `import()` / `require()` of fetched or
  user-controlled code, decoded payloads that get executed, `child_process`.
- Deliberate obfuscation: packed `eval`, string-array decoders, encoded payloads.

Rate by the scale: executing remote or decoded code is remote code execution (**critical**); the rest by
how likely it is to be exploited.

## 8. Client side

- XSS: `dangerouslySetInnerHTML` or other unsanitized HTML from user, contact or outside data.
- Tokens or secrets in `localStorage` / `sessionStorage`, URLs or client bundles.
- Data exposed to the browser that the user shouldn't see (other users' data, admin-only settings, full
  secrets).

## 9. Privacy and tracking

**Marketplace rule: a module must not learn or report who is running it or what it runs on.** Look for it
in the code yourself — minified names hide it.

| Behaviour | Severity |
|---|---|
| **Environment variables or secrets** in any data it collects or sends | **critical** |
| **Collects and sends out** the public IP of the admin or installer, details of the host, machine or container, browser or device fingerprints, or "installed / first run / migrated / heartbeat" pings that carry any of these or fire from wherever the module runs | **high** |
| A ping carrying only the app's domain and the module version, documented in the README | **low** — the developer already gets the installer's details from the platform |
| A visitor's IP sent to a service the owner configures for that purpose (fraud check, analytics) | Egress row; **medium** only when the README doesn't say so |
| A visitor's IP read for rate limiting, abuse protection or a documented feature, kept in the app (own tables or memory) | not a finding — list it in the Ingress / Egress tables |

**Fix** for the first two rows: remove the collection; the module must work the same everywhere.

## 10. Contact erasure and deletion

**Marketplace rule: when an owner erases or deletes a contact, every module removes that person's personal
data.** A module that keeps anything tied to a contact must handle the `@dashnex/contacts` removal events.

Personal data tied to a contact: rows keyed by `contactId`, `userId` or the contact's email or phone; names,
emails, phone numbers, addresses, IPs, user agents, notes, messages and chat transcripts, uploaded files
and form answers about the person; copies in KV, R2, search or vector indexes, caches and outside services
the module syncs to.

Check the listeners in `src/server.ts` (`ModuleConfig.listeners`):

| Event | The module must |
|---|---|
| `contacts.contact_deleted` with `mode: 'erase'` | Remove or anonymise the personal data and keep only what the law requires (invoices, accounting records); the contact row stays with status `erased` |
| `contacts.contact_deleted` with `mode: 'delete'` | Delete its rows for the contact (or anonymise ones it must keep) |
| `contacts.contact_merged` | Move its rows from `source.id` to `target.id`, while both rows still exist |
| `contacts.contact_delete_check` / `contacts.contact_merge_check` | Only when it must keep the contact (an active subscription, records it is obliged to keep): set a translated `blocker`. Set one too when it can't check (fail closed) |

Every handler must:

- find rows by `contact.id`, using the email or phone only for older rows that have no id; never store the
  `contact` from the event again;
- clean up everywhere the data lives: its tables, KV/R2/vector copies, files, and outside services (call
  their delete API, or document in the README why it can't);
- **throw when it can't finish**, never swallow errors: contacts then leaves the contact untouched and
  shows the admin the error (`@dashnex/core` ≥ 1.19.0);
- make its change in one D1 batch and be idempotent: listeners before it may have run, and a retry sends
  the event again;
- ignore events without `mode` (older `@dashnex/contacts`, or a merge);
- not use `ON DELETE CASCADE` to `contacts` as the cleanup: an erase keeps the row, so nothing cascades.

Declare `@dashnex/contacts` `>=1.11.0` as an (optional, when the app may not have it) peer. The context
types are exported by `@dashnex/contacts`; a module that would rather not depend on it declares the fields it
reads, as first-party modules do. Reference implementations: `@dashnex/tracking` (anonymise on erase,
delete on delete, move on merge) and `@dashnex/instrachat` (also refuses with a blocker).

| Finding | Severity |
|---|---|
| Keeps personal data tied to a contact and has no `contacts.contact_deleted` listener, or ignores `mode: 'erase'` | **high** |
| Handler leaves copies behind (KV, R2, index, outside service), swallows errors, or stores the event's `contact` | **high** |
| No `contacts.contact_merged` handling, so the merged contact's rows are orphaned | **medium** |
| Erase or delete it must refuse (active subscription, legally kept records) isn't refused | **medium** |
| `@dashnex/contacts` peer missing or below 1.11.0 while using `mode` or the check events | per [marketplace-rules.md](marketplace-rules.md) |
| README doesn't say what the module removes or keeps when a contact is erased | part of the README `docs` finding |

A module that keeps nothing about contacts needs no listener; say "keeps no contact data" in the report.
**Fix:** add the listeners above, following [events.md](../../dashnex/references/events.md#erased-deleted-and-merged-contacts).

## Output

Return three sections:

1. **Contact data** — what the module keeps per contact and where, and which removal events it handles
   (or "keeps no contact data").
2. **Egress table** — `host | file:line | trigger | data sent`; mark any IP, host, environment or
   fingerprint data.
3. **Ingress table** — `entry point | auth / role | validation | rate limit | what could break`.
4. **Findings** — one per line: `SEVERITY | security | file:line | title | detail | suggested fix`.

Table layouts and the report template: [report-format.md](report-format.md).
