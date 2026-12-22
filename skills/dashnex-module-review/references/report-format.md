# Review report format

Severity scale, finding line format, `Fix:` vs `Consider:`, how to merge and word findings, the verdict,
the Egress and Ingress tables, and a report template. Use it for the last step of a review — by an author
self-reviewing before `dashnex module submit`, or by a reviewer.

## Contents

- [Severity](#severity)
- [Areas](#areas)
- [Finding line](#finding-line)
- [Fix vs Consider](#fix-vs-consider)
- [Merging findings](#merging-findings)
- [Wording](#wording)
- [Verdict](#verdict)
- [Egress and Ingress tables](#egress-and-ingress-tables)
- [Report template](#report-template)
- [Issues for the developer](#issues-for-the-developer)

## Severity

| Severity | Meaning | Examples |
|---|---|---|
| **critical** | Exploitable now | Data exfiltration, remote code execution, auth bypass, secret leak; environment variables in collected data |
| **high** | Likely exploitable, or a serious abuse or breakage path | Plaintext stored secrets; tracking the installer's IP or machine; no URL namespace; a second copy of `react` bundled |
| **medium** | A real weakness that needs conditions, or a requirement that is broken | Unthrottled public entry point with a cost; slow listener on a public route; wrong namespace; missing `minAppVersion`; events used as commands; widget re-added after removal; README missing a required part |
| **low** | Hardening, a minor rule break, or a suggestion | Style rule breaks without effect; translations; `@dashnex/ui` components not used; `.sql` instead of TypeScript migrations; platform library in `dependencies` but not bundled; integration proposals |
| **info** | Observation, no action needed | Notable design choice; pre-existing behaviour worth knowing |

Rule-specific severities: [security.md](security.md), [marketplace-rules.md](marketplace-rules.md),
[style-checklist.md](style-checklist.md), [integrations.md](integrations.md),
[readme.md](../../dashnex-module/references/readme.md#how-review-checks-it).

## Areas

`security` · `style` · `docs` (the README) · `integration` (External API / MCP / Automations proposals).

## Finding line

Reviewers (and subagents) produce findings one per line:

```
SEVERITY | AREA | file:line | title | detail | suggested fix
```

- `file:line` — the source file and line; for compiled code the `dist/` file plus an identifier
  (function, route path, event name) when lines are meaningless.
- `title` — short, names the problem ("Stripe key stored in plaintext").
- `detail` — what is wrong and what could happen; style findings cite "(Style Guide § <section>)",
  marketplace rules "(§ Marketplace: <rule>)"; say "pre-existing" or what is uncertain.
- `suggested fix` — starts with `Fix:` or `Consider:` (next section), concrete enough to act on.

```
high | security | src/services/settings.service.ts:42 | Stripe key stored in plaintext | saveSettings() writes secretKey to acme_settings.secret_key as-is; anyone with DB access or a backup gets it. | Fix: store it with setOption('acme:stripe_key', value, { serverOnly: true }) (@dashnex/system >=1.16.0 in peerDependencies) or encrypt with AES-GCM using a key derived from APPLICATION_SECRET and a random IV per value.
high | style | dist/routes/index.js (/api/crm/contacts) | API routes outside the namespace | Routes use /api/crm/… but the package is @acme/crm, so the namespace acme is missing (§ Marketplace: namespace). | Fix: move every route under /api/acme/… (e.g. /api/acme/crm/contacts) and update client calls.
low | style | src/routes/contacts.ts:18 | Manual Zod parsing in handler | createContact() parses the body with ContactSchema (Style Guide § Architecture / Layer Responsibilities). | Consider: move the parse into ContactService.create().
```

## Fix vs Consider

| Prefix | Used for | Meaning |
|---|---|---|
| `Fix:` | critical, high, medium | A requirement: the developer must change it (before approval, or in the next version when the reviewer approves with notes). |
| `Consider:` | low | A suggestion. Never blocks approval. |
| — | info | May omit the fix when the title says it all. |

Integration findings, translation suggestions, `@dashnex/ui` usage and TypeScript migrations (instead of `.sql`, or a
missing `down()`) are always `Consider:`.

## Merging findings

1. Collect security, style, marketplace, README and integration findings.
2. Drop duplicates; keep the higher severity.
3. Drop any finding whose fix the developer can't make inside this package (moving code into `@dashnex/*`
   or another package), and any asking for unminified code or source maps.
4. Reword any fix that renames a table (D1 can't): leave the old table in place, copy what's needed.
5. Open the cited file and line of every critical and high finding and confirm it.
6. Sort by severity (critical → info); within a severity: security, style, docs, integration.
7. Number findings across the whole report.

## Wording

Findings are sent to the developer as written:

- Describe what the code does and what the page shows ("the Save button shows 'Unexpected token'"), in
  the developer's terms.
- Never refer to screenshot files or internal tooling, and never include internal links, private
  repositories, task links or people's names. Name the page, package or docs page instead.
- Fixes use exact identifiers from the code (paths, events, functions, tables) and, for platform APIs,
  the minimum version to declare in `peerDependencies`.
- Keep each finding block to 3–4 short lines; keep business sections free of jargon.

## Verdict

| Verdict | When |
|---|---|
| **approve** | Nothing to fix: no `Fix:` findings (`Consider:` and info items may be sent as notes). |
| **approve after fixes** | Only medium/low `Fix:` items the developer can fix in the next version. |
| **review carefully** | An uncertain critical or high finding a human must confirm. |
| **reject** | A confirmed critical or high finding. |

`Consider:` suggestions and `integration` findings never lower the verdict.

## Egress and Ingress tables

Egress — every outgoing request (server and browser):

| Host | file:line | Trigger | Data sent |
|---|---|---|---|
| `api.stripe.com` | `src/services/payments.ts:31` | Admin saves a product | Product name, price; secret key in `Authorization` |
| `hooks.slack.com` (owner's webhook) | `src/listeners/booking.ts:12` | Visitor books (after response) | Service, time, customer name |

Mark any IP, host, environment or fingerprint data in "Data sent". Every host must appear in the README.

Ingress — every way in:

| Entry point | Auth / role | Validation | Rate limit | What could break |
|---|---|---|---|---|
| `POST /api/acme/bookings` (public) | none | Zod `BookingSchema` | `consumeRateLimit` 5 / 10 min per IP | Slack spam without the limit |
| `mcp: acme_bookings_cancel` | `admin` | Zod args | — | Cancels any booking of this app (intended) |
| `schedule: hourly reminders` | system | — | — | Sends emails for every booking in the next 24 h |

## Report template

Use for a self-review before `dashnex module submit` and for a reviewer's report. Save it as Markdown.

````markdown
## <package>@<version> — compared with <previous version> | first release
**Verdict: approve | approve after fixes | review carefully | reject.** One or two sentences why.

**What it does:** 3–5 sentences in business language — who uses it, what problem it solves, main
screens and features, what it connects to, what data it stores and what it doesn't touch.

**What changed:** business-language summary of features added or removed, behaviour changes, new
outside services, new data stored, new permissions. "First release." when there is no previous version.

---

### Findings

**1. High · security — Stripe key stored in plaintext**
- Location: `src/services/settings.service.ts` (`saveSettings`)
- Issue: the secret key is written to `acme_settings.secret_key` as-is; anyone with database access or a
  backup can use it.
- Fix: store it with `setOption('acme:stripe_key', value, { serverOnly: true })` and declare
  `"@dashnex/system": ">=1.16.0"` in `peerDependencies`.

**2. Low · integration — Offer bookings through External API and MCP**
- Location: `src/server.ts`
- Issue: other systems and AI agents can't list or cancel bookings.
- Consider: External API `GET /acme/bookings`, … ; MCP tools `acme_bookings_list`, … .

(continue numbering; critical → info; security before style before docs before integration; low
findings use "Consider:", info may omit Issue)

---

### Outgoing requests
<one line on where everything goes>

| Host | file:line | Trigger | Data sent |
|---|---|---|---|

### Ways in

| Entry point | Auth / role | Validation | Rate limit | What could break |
|---|---|---|---|---|

### API, MCP and Automations
- API and MCP: Proposed — see finding #N | Already provided — <what exists> (gaps in #N) | Not needed — <reason>.
- Automations: Proposed — see finding #N | Already provided — … | Not needed — no contact-related logic.

### README
Complete — a business and a developer can tell what they get. | Gaps — see finding #N: <missing or wrong parts>.

### UI
<what was opened (roles, dark theme, mobile) and the problems seen, each tied to a finding; or "not run">

**Not checkable from dist:** <comma-separated list, or "none">.
````

## Issues for the developer

When a version is rejected or approved with notes, the chosen findings are sent as one Markdown
document. Number each issue as its own paragraph (`1.`, `2.`, …) — the module page counts issues by
numbered paragraphs:

```markdown
1. **Stripe key stored in plaintext** (high · security)
   Location: `src/services/settings.service.ts` (`saveSettings`)
   Issue: the secret key is written to `acme_settings.secret_key` as-is.
   Fix: store it with `setOption('acme:stripe_key', value, { serverOnly: true })` and declare
   `"@dashnex/system": ">=1.16.0"` in `peerDependencies`.

2. **API routes outside the namespace** (high · style)
   Location: `src/routes/index.ts`
   Issue: routes use `/api/crm/…` but the package is `@acme/crm`.
   Fix: move every route under `/api/acme/…` and update the client calls.
```

The developer sees them on the module page (with a copy button for their AI agent) and in the decision
email; they fix every `Fix:` item, bump the version and submit again
([lifecycle.md](../../dashnex-module/references/lifecycle.md#11-review-and-decision)).
