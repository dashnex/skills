# Publishing a module

Versions, `package.json` fields that matter for publishing, `peerDependencies` vs `minAppVersion`,
published files, the DashNex registry, submission and module statuses, changelog and release notes.
Read it before bumping a version, changing dependencies, or submitting.

## Contents

- [Versions](#versions)
- [package.json for publishing](#packagejson-for-publishing)
- [peerDependencies vs minAppVersion](#peerdependencies-vs-minappversion)
- [Dependencies](#dependencies)
- [Published files](#published-files)
- [The registry](#the-registry)
- [Statuses](#statuses)
- [Changelog and release notes](#changelog-and-release-notes)
- [Pre-submit checklist](#pre-submit-checklist)

## Versions

- Use semver `MAJOR.MINOR.PATCH`. `dashnex module init` starts at `0.1.0`.
- Bump in the module folder: `pnpm version patch|minor|major` (or edit `version`).
  - **patch** — fixes, no behaviour change for other modules.
  - **minor** — new features, new events/endpoints/tools/exports; backward compatible.
  - **major** — breaking for other modules or owners: removed or renamed events, payload fields,
    exports, endpoints, MCP tools, automation step types, settings; migrations that drop data.
- Each submission must be **higher than the newest submitted version of any status** — a rejected
  `1.2.0` means the fix is `1.2.1` or later. Prerelease versions (`1.2.0-beta.1`) compare by semver;
  build metadata (`+sha`) is not accepted by the CLI's check. Prefer plain releases for submissions.
- A version number can be published only once (the registry answers `409 version already exists`).
- Only one version per module can be in review at a time.

## package.json for publishing

`dashnex module init` sets `name`, `description` and `version`; keep the rest of the template and adjust:

```json
{
  "name": "@acme/crm",
  "version": "1.2.0",
  "description": "Acme CRM",
  "type": "module",
  "dashnex": { "minAppVersion": "1.1.0" },
  "exports": {
    ".": { "types": "./dist/server.d.ts", "default": "./dist/server.js" },
    "./client": { "types": "./dist/client.d.ts", "default": "./dist/client.js" },
    "./pages": { "types": "./dist/pages/index.d.ts", "default": "./dist/pages/index.js" }
  },
  "scripts": { "build": "vite build", "dev": "vite build --watch --mode development", "test": "vitest run" },
  "files": ["dist", "migrations", "public", "dashnex.json", "AGENTS.md", "CLAUDE.md"],
  "peerDependencies": {
    "@dashnex/core": "^1.12.0",
    "@dashnex/system": "^1.18.0",
    "@dashnex/ui": "^1.2.6",
    "@dashnex/auth": "^1.10.12",
    "@dashnex/emails": ">=1.9.1",
    "drizzle-orm": "^0.45.1",
    "react": "^19.2.8",
    "react-dom": "^19.2.8",
    "zod": "^4.0.0"
  },
  "peerDependenciesMeta": { "@dashnex/emails": { "optional": true } },
  "publishConfig": { "registry": "https://npm.dashnex.com/" }
}
```

| Field | Rule |
|---|---|
| `name` | Must equal the reserved package name; `submit` refuses anything else. Never rename. |
| `version` | Required; see [Versions](#versions). |
| `description` | Short, business language. |
| `dashnex.minAppVersion` | Required by review: valid semver. Inclusive floor for the **app template** version. |
| `dashnex.maxAppVersion` | Optional, advisory "last tested on": newer apps are not blocked, they show a "may not work with your app version" badge. |
| `exports` | `.` = server entry, `./client` = client entry (always required), `./pages` = page list for the server. Module CLI commands are loaded from `dist/commands/index.js` of an installed package, so a module that ships commands adds `commands: 'src/commands/index.ts'` to the Vite `build.lib.entry` ([cli.md](../../dashnex/references/cli.md)). See [module-config.md](../../dashnex/references/module-config.md). |
| `files` | Allowlist of what is published; see [Published files](#published-files). |
| `peerDependencies` | Platform modules and libraries the app provides, with minimum versions. |
| `dependencies` | Only third-party packages the app does not ship. Empty is the norm. |
| `scripts` | No `preinstall` / `install` / `postinstall` — reviewers report install scripts as a supply-chain risk. |

`dashnex.json` (bindings, variables, roles, env) ships with the package; see
[module-config.md](../../dashnex/references/module-config.md). Declare only what the module uses.

## peerDependencies vs minAppVersion

| | `peerDependencies` | `dashnex.minAppVersion` |
|---|---|---|
| Gates | Versions of platform modules (`@dashnex/core`, `@dashnex/system`, `@dashnex/contacts`, …) and shared libraries | The app/template code version only |
| On install | The installer checks the ranges and offers to update the app's platform modules that are too old (owners can also set versions in the UI or the app's `package.json`) | An older app cannot install or upgrade to this version; the owner sees "Requires app vX" |
| Raise it when | You use an API added in a newer platform module version | The module needs something in the app template itself |

- Every platform API you call must be covered by the peer minimum of the module that provides it. A
  missing or too-low minimum is a review finding; raising `minAppVersion` instead is never the fix.
- Optional integrations (the app may not have the module): list them in `peerDependencies` **and** mark
  them optional in `peerDependenciesMeta`, and import them dynamically in `try/catch`
  (`@dashnex/api`, `@dashnex/mcp`, `@dashnex/emails`, `@dashnex/instrachat`, another developer's module).
- The registry forwards your `dependencies` + `peerDependencies` on other DashNex modules (`@dashnex/*`
  and reserved developer packages) to DashNex, so installs and upgrades pull them in as a cascade.

Common minimums (check the CHANGELOG of the package you use; "Since" notes in the `dashnex` skill):

| You use | Declare |
|---|---|
| `consumeRateLimit`, `checkRateLimit`, form tokens, `getClientIp` | `"@dashnex/core": ">=1.6.0"`; `>=1.22.1` when a limit protects cost or security |
| `waitUntil(promise)` / `context.waitUntil` | `"@dashnex/core": ">=1.11.0"` |
| `setOption(key, value, { serverOnly: true })` | `"@dashnex/system": ">=1.16.0"` |
| `contacts.optin_submitted`, `source` on `contacts.contact_created` | `"@dashnex/contacts": ">=1.9.0"` |
| `contacts.contact_delete_check`, `contacts.contact_merge_check`, `contacts.contact_merged`, `mode` on `contacts.contact_deleted`, `erasedLookup` | `"@dashnex/contacts": ">=1.11.0"` |
| `user` on `contacts.contact_deleted`, `ContactAccount` | `"@dashnex/contacts": ">=1.13.0"` |
| `instrachat.message_received`, `instrachat.conversation_escalated` | `"@dashnex/instrachat": ">=1.3.1"` (optional peer) |
| `instrachat.contact_data_removed`, `instrachat.contact_data_moved` | `"@dashnex/instrachat": ">=1.5.0"` (optional peer) |
| Automations triggers/conditions/actions, `getAutomations` | `"@dashnex/emails": ">=1.9.1"` (optional peer) |

## Dependencies

- Packages the app ships are **peers**, never `dependencies` and never bundled into `dist/`: `react`,
  `react-dom`, `vinext`, `drizzle-orm`, `zod`, `@paralleldrive/cuid2`, `next-intl`, `lexical` and
  `@lexical/*`, `dompurify`. Libraries inside `@dashnex/ui` (`lucide-react`, `react-hook-form`, `sonner`, …)
  are not shipped by the app: list one in `dependencies` when you import it directly. Severities:
  [marketplace-rules.md](../../dashnex-module-review/references/marketplace-rules.md#platform-libraries).
  For now `libphonenumber-js` and `date-fns` go in `dependencies` ([ui.md](../../dashnex/references/ui.md#libraries)).
- Keep the template's Vite `external` rule: every bare import stays external, so nothing from
  `node_modules` is bundled into `dist/`. Bundling `react`, `react-dom`, `drizzle-orm` or `zod`
  is a high finding.
- Third-party `dependencies`: pin to a registry version (no git/URL/file specs), prefer well-known
  packages, and expect reviewers to check each new or changed one.

## Published files

- `files` in the template: `dist`, `migrations`, `public`, `dashnex.json`, `AGENTS.md`, `CLAUDE.md`.
  npm always adds `package.json` and `README.md`. Add `CHANGELOG.md` to `files` if you want it in the
  package.
- Migrations ship as source in `migrations/` and must be self-contained (no imports from `../src`).
- Never publish `.env*`, `.npmrc`, keys, test fixtures with real data, `src/` you don't need, or agent
  folders (`.claude/`, `.agents/`). Check before submitting:

```bash
cd packages/crm && pnpm build && npm pack --dry-run
```

- Minified `dist/` and missing source maps are your choice and never a review finding; deliberate
  obfuscation is.

## The registry

- `https://npm.dashnex.com/` hosts `@dashnex/*` and every developer namespace. It has **no fallback to
  public npm** for those scopes.
- `dashnex app pull` writes the app's `.npmrc` (`@dashnex:registry=…`, `@<namespace>:registry=…`, and a
  token bound to your business). `module init`, `module upload` and
  `module submit` copy it into the module.
- A business token can publish only package names that business has reserved.
- `dashnex module upload` and `dashnex module submit` publish with `--tag review`; developer publishes never move `latest`.
  Unreviewed and rejected versions are visible only to your business. The first version
  becomes public when it is approved; an update when it is released. `latest` then moves to it when it is the
  highest public version.
- Publish through `dashnex module submit`, or `dashnex module upload` and submit in the portal. A manual `npm publish` uploads a version but does not submit
  it for review; run `dashnex module submit` afterwards (it skips publishing a version that already exists).

## Statuses

Module status on the Developers page:

| Status | Meaning | Next |
|---|---|---|
| `reserved` | Name held, nothing submitted yet; shows days left | `module init`, build, submit before it expires |
| `in_review` | A version waits for a decision | Wait; you cannot submit another |
| `rejected` | Newest version rejected; issues on the module page | Fix, bump, submit |
| `approved` | A version is approved, listing not published yet | Complete the Publish panel |
| `live` | Listed (or, Licensed · Private, sellable); an approved update is released automatically or when you choose | Ship new versions; edit listing |
| `unpublished` | Was live, removed from the marketplace; installs keep working | Publish again (no review) |

A live module can also show a newer version **In review**, **Rejected**, **Approved** or **Scheduled** next to its live
version.

Submission statuses: `in_review` → `approved` | `rejected` (with issues). Reservation statuses:
`reserved` → `submitted` (first submission) → `published` (first publish), or `expired` (not
submitted in time, or only rejected versions for 90 days after the last rejection).

Server codes behind CLI messages ([lifecycle.md](lifecycle.md#10-submit-dashnex-module-submit) has the
messages and fixes): `agreement_required`, `not_reserved`, `ambiguous_address`, `in_review`,
`version_not_higher`, `version_not_published`.

## Changelog and release notes

- Keep `CHANGELOG.md` in the module: newest first, one `## x.y.z — YYYY-MM-DD` heading per version, a
  short business-language summary, then `### New features` / `### Improvements` / `### Bug fixes` /
  `### Breaking changes`. Name new events, endpoints, tools and settings exactly. Reviewers read it to
  understand what changed, but verify every claim in the code.
- **Release notes** shown by DashNex for a version can be sent to the registry after the version is
  published (not part of `package.json`; not published with the package):

```bash
cd packages/crm
REGISTRY=https://npm.dashnex.com          # the registry URL from .npmrc
NPM_TOKEN=...                             # the token from .npmrc; never commit or print it
NAME=$(node -p "require('./package.json').name")
VERSION=$(node -p "require('./package.json').version")
curl -X PUT "$REGISTRY/$NAME/-/release-notes/$VERSION" \
  -H "Authorization: Bearer $NPM_TOKEN" \
  -H "Content-Type: text/markdown" \
  --data-binary @RELEASE_NOTES.md
```

  Plain text or Markdown, up to 60,000 characters; run again to replace, send an empty body to clear.
  `404` means the version isn't published yet. JSON `{ "releaseNotes": "…" }` with
  `Content-Type: application/json` also works.

## Pre-submit checklist

- [ ] `version` is higher than the last submitted version; CHANGELOG has an entry for it.
- [ ] `name` equals the reserved package; `dashnex.minAppVersion` is valid semver.
- [ ] Every platform API used is covered by a `peerDependencies` minimum; optional integrations are
      optional peers imported dynamically.
- [ ] No platform library in `dependencies` or bundled in `dist/`; no install scripts.
- [ ] `npm pack --dry-run` lists only `dist`, `migrations`, `public`, `dashnex.json`, docs.
- [ ] `pnpm build` and `pnpm test` pass; `dashnex check` passes in the app.
- [ ] Admin pages and API routes are under `/admin/<namespace>/` and `/api/<namespace>/`.
- [ ] README complete and matching the code ([readme.md](readme.md)).
- [ ] `dashnex-module-review` self-review has no open `Fix:` findings.
