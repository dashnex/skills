# Common review problems

The problems marketplace reviews find most often, how to avoid each, and where the rule is explained.
Read it before you start a module and again before every `dashnex module submit`.

## Contents

- [Problems you must fix](#problems-you-must-fix)
- [Problems that come back in almost every review](#problems-that-come-back-in-almost-every-review)
- [Before you resubmit](#before-you-resubmit)

## Problems you must fix

| Problem | Do this instead | Rule |
|---|---|---|
| A webhook URL, bot token or API key saved as plain text. A webhook URL that contains a key is a secret too. | Save it with `setOption(key, value, { serverOnly: true })`, or encrypt it. | [security.md](../../dashnex/references/security.md#secrets) |
| Admin pages or API routes outside `/admin/<namespace>/…` and `/api/<namespace>/…`. The namespace is your package scope, not the module name. | Move them, and update links and client calls. | [marketplace-rules.md](../../dashnex-module-review/references/marketplace-rules.md#namespace) |
| A public page at a fixed general address such as `/book`, `/pay` or `/hub`. | Let the app's admin change the address in your settings. | [pages.md](../../dashnex/references/pages.md#public-addresses-the-admin-can-change) |
| A public form or endpoint that sends SMS or email, posts to a chat, or calls a paid API without a real limit. A counter in memory is not a limit: every worker has its own. | `consumeRateLimit` per visitor and per recipient, plus a cap for the whole app. Confirm an address before you add it to a list. | [abuse-protection.md](../../dashnex/references/abuse-protection.md) |
| An event used to make another module act or to get data from it, or calling another module's HTTP routes with the admin's cookies. | Import the service that module exports, and export one from yours. | [events.md](../../dashnex/references/events.md#the-rule-collect-or-announce-never-command) |
| Personal data about a contact that stays after the contact is erased. | Listen to `contacts.contact_deleted` and `contacts.contact_merged`. | [events.md](../../dashnex/references/events.md#erased-deleted-and-merged-contacts) |
| README promises something the code doesn't do, or leaves out an event, a limit or an outside service. | Compare it with the code in every version. | [readme.md](readme.md) |
| A visitor types an email and is treated as its owner: the form changes that client's saved details, shows them, or lets a stranger lock the client out. | Until the email is confirmed, keep what was typed on the new record only and reveal nothing about the existing client. | [security.md](../../dashnex/references/security.md#an-email-someone-typed-is-not-proof) |
| Works with a few records and fails with more: over 100 values in one query, or a search text over 50 bytes. | Split `inArray` lists and multi-row inserts, search with `instr()`, and try the module with 10, 100 and 200 records. | [database.md](../../dashnex/references/database.md#cloudflare-d1-constraints) |
| A failure looks like success or like an empty list: "Saved" when nothing was saved, "No deals yet" when the request failed. | Check the result of every call, show the error with a way to try again, and keep what the user typed. | [ui.md](../../dashnex/references/ui.md#feedback-errors-confirmations-toasts) |

## Problems that come back in almost every review

| Problem | Do this instead | Rule |
|---|---|---|
| Only English, empty `es` / `pt` catalogs, or text outside the catalog (previews, error messages, internal codes shown to owners). | Put every string in `en`, then add `es`, `es-419` and `pt`. | [localization.md](../../dashnex/references/localization.md) |
| Own buttons, dialogs, toasts and fixed colours. | Prefer `@dashnex/ui` components and theme colours; check the dark theme and a phone screen. | [ui.md](../../dashnex/references/ui.md) |
| One database query per row in a loop, or loading all rows to count or filter them. | One query with a JOIN, `COUNT(*)`, an index on the column you filter by, `db.batch` for many writes. | [style-guide.md](../../dashnex/references/style-guide.md#database--migrations) |
| Failures that are swallowed, or logged only when `DEBUG` is set. | `console.error` without a check for real errors. | [style-guide.md](../../dashnex/references/style-guide.md#logging) |
| Business logic in route handlers and listeners; `try/catch` and hand-built responses in handlers. | Handler: read input, call a service, return the value. Throw `HttpError` for known errors. | [style-guide.md](../../dashnex/references/style-guide.md#architecture--layer-responsibilities) |
| Services that take IDs, long argument lists or `unknown`. | Pass the loaded object and typed parameters. | [style-guide.md](../../dashnex/references/style-guide.md#function-parameters) |
| Input checked by hand next to, or instead of, a schema. | One Zod schema per input. | [style-guide.md](../../dashnex/references/style-guide.md#input-validation) |
| Paths that name an action for ordinary create, update or delete; `PUT` for partial updates. | Use the HTTP method; `PATCH` for partial updates. | [style-guide.md](../../dashnex/references/style-guide.md#rest-api-design) |
| `fetch().then()` in components, `Content-Type` set by hand. | A client service in `services/client/` that uses the auth fetch. | [style-guide.md](../../dashnex/references/style-guide.md#frontend-data-fetching) |
| Own country lists or phone checks. | The platform's country lists and `libphonenumber-js`. | [ui.md](../../dashnex/references/ui.md#libraries) |
| Leftover template files, unused tables, unused dependencies. | Remove them before you submit. | [style-guide.md](../../dashnex/references/style-guide.md#code-organization) |

## Before you resubmit

- Fix every `Fix:` item from the last review; the next review checks them first.
- Look for the same problem elsewhere in the module, not only at the line that was named.
- Never rewrite a migration that was already released, even to fix a finding: add a new one.
