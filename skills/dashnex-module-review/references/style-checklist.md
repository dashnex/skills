# Style guide checklist

How to review a module against the DashNex Developer Style Guide section by section: what to look for
in source or compiled `dist/`, what isn't checkable, what isn't a finding, and how to write the finding.
Read it for step 4 of a review; the rules themselves are in
[style-guide.md](../../dashnex/references/style-guide.md) — read the guide completely first.

## Contents

- [Ground rules](#ground-rules)
- [Finding format and severity](#finding-format-and-severity)
- [Section by section](#section-by-section)
- [Marketplace rules](#marketplace-rules)
- [UI checks](#ui-checks)
- [Not checkable from dist](#not-checkable-from-dist)

## Ground rules

- **Read only.** Don't install, import, require or run the package.
- **Cite the section.** Every style finding names the guide section: "(Style Guide § Error Handling)".
- **Only ask for what the developer controls.** Refactoring (deduplication, extracting shared code,
  moving logic between layers) only within this package. Code duplicated from or overlapping with
  `@dashnex/*` or another module is not a finding. Never suggest moving code into `@dashnex/core` or any
  other package — this applies to the guide's own "Separation of Responsibilities" and "Code
  Organization" advice about shared packages, which is for platform developers.
- **No security here** unless a style rule covers it (e.g. Authorization, `sql.raw`). Security issues go
  to [security.md](security.md).
- Don't report minification or missing source maps.
- On a new version, focus on changed code; report pre-existing issues as "pre-existing".

## Finding format and severity

One per line:

```
SEVERITY | style | file:line | title | detail (Style Guide § <section>) | suggested fix
```

Severity follows [report-format.md](report-format.md#severity). For style:

- **low** (`Consider:`) — an ordinary rule break that doesn't change behaviour (naming, parameter shape,
  layer placement, missing empty lines, `any` types).
- **medium** (`Fix:`) — a rule break with a real effect: wrong status codes or response shapes that break
  clients, N+1 queries or full scans on growing tables, missing Zod validation on user input, errors
  swallowed so the UI shows success, logs on every request without the `DEBUG` check, broken UI for
  owners or visitors.
- **high** — only when the style issue also breaks the app or exposes data (usually reported under
  security instead).

## Section by section

Walk the guide in order. For each rule, check the code; skip what can't be judged and list it at the end.

| Guide section | Look for |
|---|---|
| **REST API Design** | Route list (`src/routes/`, `dist/routes/index.js`): methods match the operation (`GET` read, `POST` create, `PATCH` partial and `PUT` full update, `DELETE` delete); no verb postfixes on CRUD (`POST …/bulk/delete`); paths name resources; RESTful nesting `/api/<namespace>/<entity>/:id/<relation>`. Also the namespace rule ([marketplace-rules.md](marketplace-rules.md#namespace)). |
| **Response Format** | Handlers return plain objects / `{ data, status }` / nothing; a `Response` built by hand only for files, streams, redirects and webhook reply formats; no `return { error, status }`. These send wrong answers → **medium**: `{ error }` alone (answers 200 with `success: true`), fields next to `data` (dropped, such as `total`), an entity with its own `status`, `data`, `error` or `success` column returned unwrapped. |
| **Error Handling** | No `try/catch` in route handlers that turns errors into responses; known conditions throw `HttpError(message, status)` from `@dashnex/core`; Zod errors left to `core.error`. A duplicate the user can cause inside `db.batch()` answers 409 only with `"@dashnex/core": ">=1.22.4"` as a peer or when the module catches it ([database.md](../../dashnex/references/database.md#queries)); neither → **medium**. |
| **Headers** | No manual `Content-Type` or other headers the framework or `authFetch` already sets. |
| **Architecture / Layer Responsibilities** | Handlers thin (extract params, current user, call service, return) — no business logic, Zod parsing or DB calls in handlers; services own validation, queries and rules and return entities, booleans or `{ items, total }` — never `Response` objects or ad-hoc error envelopes; services imported as singletons, not passed as parameters; MCP tools and External API handlers are thin wrappers over services. |
| **Input Validation** | Every user input (route body/query/params, MCP args, External API bodies, webhook payloads, settings forms) parsed with a Zod schema; no hand-written checks duplicating a schema. Two traps that save or return wrong data → **medium** ([best-practices.md](../../dashnex/references/best-practices.md#schemas-zod)): `z.coerce.boolean()` on text (`"false"` becomes `true`; use `z.stringbool()`), and an update schema made with `.partial()` from one with defaults (a missing field is reset to its default). |
| **Function Parameters** | Services take entity objects, not IDs; few required args as positional params; options object only for many optional fields; `Date` not `string` for dates; no `any`, `unknown` or `Record<string, unknown>` where a type is known. |
| **Naming** | No `Array`/`String`/`List` in variable names; self-descriptive reusable service method names; boolean methods read as questions (`hasAccess`, `isActive`). |
| **Query Design** | Related data fetched with JOINs instead of post-processing loops. |
| **Logging** | `console.log`/`info`/`debug`/`warn` wrapped in `process.env.DEBUG && …`. `console.error` is always allowed. |
| **Return Types** | Full entities (joined relations as nested objects), not cherry-picked column objects; aggregates structured around entities; declared return types. |
| **Authorization** | No redundant checks when the route's `roles` already guarantee access; role hierarchy respected (`owner` ⊃ `admin` ⊃ `user`); guards in separate files. Missing checks are security findings. |
| **Database / Migrations** | No `CHECK` constraints for value lists; indexed lookups instead of scans; `COUNT(*)` instead of loading rows; no N+1; similar queries combined; no `sql.raw` with interpolation; **no transactions** (D1); migrations of one feature merged; a released migration never edited or renamed (apps that already ran it skip an edited file and run a renamed one again → **high** when that loses data or the code needs the change); the model matches `CREATE TABLE`, defaults included (Drizzle inserts `NULL` for a default set only in SQL); at most 100 parameters per statement and 50 bytes per `LIKE` pattern (longer ones fail at run time → **medium**); dates written in SQL use the same ISO format as `date()`; a second D1 database isn't migrated by the platform; a column or table the previous version still uses isn't dropped or renamed in the same release (the old code keeps running during a deploy and after a rollback → **medium**); no `DROP TABLE` or bulk delete of a table others reference with `ON DELETE CASCADE` (deletes their rows too → **high**); TypeScript migrations use `ctx.execute` / `ctx.query` with `?` placeholders, are self-contained (no `../src` imports) and have `down()` when reversible. Asking for a TypeScript migration instead of `.sql`, or for a missing `down()`, is always **low**, `Consider:`; a migration that loses data, fails or can't be re-run safely is rated by its effect. Never ask to rename a table. |
| **Separation of Responsibilities / Where Code Belongs** | Only the cross-module rule applies to marketplace modules: no queries or joins on another module's tables (also through its exported models) and no foreign keys to them — use its exported service or events. |
| **Code Organization** | No dead code or unused files; models exported from the server entry; standalone functions outside classes; empty lines between logical blocks and before `return`. |
| **Use Framework Features** | Built-in utilities used (route handler `params` argument, `authFetch`, `HttpError`) instead of re-implementations. Not using `@dashnex/ui` components is always **low**, `Consider:` ([marketplace-rules.md](marketplace-rules.md#platform-libraries)); report it once. |
| **Frontend Data Fetching** | No `fetch().then().catch()` chains in components; client service functions in `services/client/` called with `async`/`await`. |
| **General** | No artificial limits without a technical reason; no re-implementation of what the framework already does. No promise left neither awaited nor passed to `waitUntil`: the work is cancelled when the response is sent → **medium** ([best-practices.md](../../dashnex/references/best-practices.md#background-work-waituntil)). |

For compiled code: route and page arrays, `HttpError` usage, `sql.raw`, `console.*` calls, `fetch`
chains in components, transactions, migrations (shipped as source) and `package.json` are all readable
in `dist/`; most naming and formatting rules are not.

## Marketplace rules

Check the marketplace rules in the same pass and cite them as "§ Marketplace: <rule>" (they are not in
the guide): namespace, minAppVersion, translations, platform libraries, events, module setup, widgets —
[marketplace-rules.md](marketplace-rules.md).

## UI checks

When the module can be run (for example your own module in a local app), open every
page, dialog, drawer, popover, dropdown, tab, filter and detail view, in the empty / not-configured state
and with data, as the lowest role that can see each page. Then:

- **Dark theme:** the main page in its main state, its busiest dialog or panel, and one more page —
  look for unreadable text, white boxes, hard-coded colours.
- **Mobile:** every page — look for content cut off or scrolling sideways.
- **States and feedback:** each list has a loading, an empty and an error state; a failed save shows an error next
  to the form (`toast()` shows nothing unless the page renders `<Toaster />`); destructive actions ask first
  ([ui.md](../../dashnex/references/ui.md#feedback-errors-confirmations-toasts)). A failure the user can't see → **medium**. Also try a save with the network off: a form stuck on "Saving" → **medium**.
- **`Upload` on a page for members or visitors:** its route is for admins only, so it always fails → **medium**.
- Everywhere: untranslated, placeholder or raw-key text; raw error messages or stack traces; broken
  images or icons; overlapping or misaligned layout; controls that look disabled or missing; another
  business's or user's data on screen.

Each problem is a style finding (security if it leaks data). Describe what the page shows ("Settings in
dark theme: labels are unreadable"); never refer to screenshots or the test setup by name in a finding.

## Not checkable from dist

End the style section with a short comma-separated list of rules that couldn't be judged from compiled
output (e.g. "Naming of local variables, empty lines between blocks, `any` types, handler parameter
types"). An author reviewing their own source checks these too.
