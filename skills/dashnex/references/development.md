# Development Workflow

Set up a DashNex app locally, run the dev server, develop modules linked into the app, test, check and ship, and keep the project in git. Read when starting work on an app or module, or when the local setup misbehaves.

## Contents

- [Prerequisites](#prerequisites)
- [Get an app running locally](#get-an-app-running-locally)
- [The dev server](#the-dev-server)
- [Files you must not edit](#files-you-must-not-edit)
- [Developing a module inside the app](#developing-a-module-inside-the-app)
- [Dependencies](#dependencies)
- [Testing](#testing)
- [Check, push, deploy, observe](#check-push-deploy-observe)
- [Git and GitHub](#git-and-github)
- [Troubleshooting](#troubleshooting)

## Prerequisites

- Node.js ≥ 22 and **pnpm** (the CLI falls back to npm, but pnpm is the supported package manager).
- The CLI: `npm install -g @dashnex/cli` (also published as `dashnex`); keep it current with `dashnex update`.
- A DashNex business account. Marketplace modules also need the Developers program and a reserved module name (see [../../dashnex-module/references/lifecycle.md](../../dashnex-module/references/lifecycle.md)).
- All `@dashnex/*` packages come from the DashNex registry `https://npm.dashnex.com/`. The app's `.npmrc` (registry + token) is written by the platform: deploy the app once, then `dashnex app pull`. Older docs about GitHub Packages tokens are obsolete.

## Get an app running locally

```bash
dashnex login                     # human signs in through the browser
dashnex app create                # new app (or skip if the business already has one)
dashnex app pull my-app           # download it; interactive mode offers install → migrate → dev
cd my-app
dashnex install                   # pnpm install; postinstall runs `dashnex postinstall && dashnex build`
dashnex db migrate                # create/update the local database (all modules' + app migrations)
dashnex dev                       # start the dev server
```

`dashnex app pull` also writes the platform-generated `.env`, `wrangler.jsonc` and `.npmrc` (registry token) and sets up the local session that connector bindings use. Re-run it after changes made on the platform (new installed modules, bindings, settings) — interactively, so you see what it would overwrite ([cli.md](cli.md#push-and-pull-sync-rules)).

## The dev server

```bash
dashnex dev                       # port: --port, else PORT, else 3000
dashnex dev --host 0.0.0.0        # inside Docker / reachable from the LAN
dashnex dev --https               # trusted local certificate (mkcert, downloaded on first use)
```

- Runs the app's `dev` script (Vite + vinext + the worker runtime). Requests go through the DashNex router first, then fall back to vinext's `src/app/` routes.
- The local database lives in `.wrangler/` (SQLite). `dashnex app clear` deletes it only when you answer yes to its separate question; with `-y`/`--ci` it is kept.
- **Connector bindings are real**: AI, browser, email and other DashNex services are reached through the DashNex gateway and are billed; emails are really sent. Queue messages, payment webhooks and inbound email go to the deployed app, not to your machine. See [bindings.md](bindings.md#connector-bindings-service-ai-rag-browser-emails).
- Set `DEBUG=1` (e.g. in `.env.local`) to log routing, events and `debug()` calls.
- Local overrides go in `.env.local` (gitignored, never pushed). Don't create a `.dev.vars` file unless you know why: when it exists the local worker reads it **instead of** the `.env` files.
- After changing `dashnex.json`, adding/removing a module or changing `package.json` dependencies: `dashnex install` (or at least `dashnex build`), then restart `dashnex dev`.
- Trigger cron locally: [schedules.md](schedules.md#local-testing).

## Files you must not edit

| Path | Owner | Regenerate with |
|---|---|---|
| `src/dashnex/*` (`client.tsx`, `server.ts`, `worker.ts`, `pages.ts`, `dashnex.css`) | `dashnex build` | `dashnex build` |
| `.env` | platform | `dashnex app pull` |
| `.npmrc` | platform (registry + token) | deploy once, then `dashnex app pull` |
| `wrangler.jsonc` | platform | `dashnex app pull` (never pushed) |
| `.github/` | platform | never pushed |
| `.dashnex/` | CLI session (tokens) and push/pull sync history | `dashnex login`; never delete it — without history the next push and pull delete nothing, and both then start a new history |

App-level pages, routes and listeners go in the app's own `src/server.ts` / `src/client.ts` (registered as the `app` module) or in `src/app/` (vinext file routes). See [overview.md](overview.md).

## Developing a module inside the app

Modules are developed **inside an app**, in `packages/<folder>`, linked with a `link:` dependency.

### Create and link

```bash
dashnex module init crm           # marketplace module: creates packages/crm from the template and links it
cd packages/crm && pnpm install && cd ../..
dashnex install && dashnex dev
```

`module init` adds `"@acme/crm": "link:packages/crm"` to the app's `dependencies`. To link a module by hand (e.g. a platform module you are changing), clone it into `packages/` and add the same kind of entry:

```json
{ "dependencies": { "@dashnex/ui": "link:packages/dashnex-ui" } }
```

Then `dashnex install`. Keep linked modules **under `packages/`** — `dashnex build` treats only `link:packages/…` (or `link:./packages/…`) dependencies as source-linked.

### How linked modules behave in `dashnex dev`

- **No build needed.** The dev server reads the module's `src/` directly: pages and components hot-update in the browser; server code (routes, services, listeners, models) is reloaded in the worker on save. If a server change doesn't show up (new route, new listener), restart `dashnex dev`.
- `./worker` resolves to `src/worker.ts`; CLI commands load from `src/commands/index.ts`; global styles come from `src/styles/globals.css` or `src/styles.css`.
- Every consumer (the app, other modules, installed modules) uses the same live copy — linking `@dashnex/ui` makes all modules use your UI changes immediately.
- Run `pnpm install` inside the module once (for its devDependencies, types and tests).
- `pnpm build` inside the module is needed only to verify the published output; `dashnex check` and `dashnex module submit` build it for you.
- New migrations in the module: `dashnex db migrate` in the app folder.

## Dependencies

- Before adding an npm package to a module, check whether the app already ships it (`react`, `react-dom`, `zod`, `drizzle-orm`, `@paralleldrive/cuid2`, `lexical`, `next-intl`, `vinext` …). Declare those as **`peerDependencies`** (plus `devDependencies` for local builds/tests) so the app's single copy is used.
- Declare every `@dashnex/*` package you import in `peerDependencies` with the minimum version whose features you use (e.g. `"@dashnex/core": "^1.11.0"` for `waitUntil`). See [module-config.md](module-config.md).
- On deploy the platform installs only the app root; a linked module's own `dependencies` are not installed there. Prefer packages the app already has, and let `dashnex check` confirm the module still builds.
- Install with pnpm in the right folder: app dependencies in the app root, module devDependencies inside `packages/<folder>`.

## Testing

Modules use **Vitest** (preinstalled in the module template).

- Put tests in `tests/` (the template's `vitest.config.ts` includes `tests/**/*.{test,spec}.{ts,tsx,…}`), mirroring `src/` (`tests/services/contact.service.test.ts`).
- Run `pnpm test` in the module folder. `dashnex check` (and therefore `dashnex app push`) runs each linked module's `test` script with `CI=true`; a failing test blocks the push. `dashnex module submit` does **not** run tests — run them before submitting.
- Test services and handlers, not the framework. Mock `@dashnex/core` and your own service modules with `vi.mock`:

```ts
// tests/routes/contacts.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@dashnex/core', () => ({
  HttpError: class HttpError extends Error {
    constructor(message: string, public status = 500) { super(message); this.name = 'HttpError' }
  },
}))

const service = { getContact: vi.fn() }
vi.mock('../../src/services/contact.service.js', () => ({ getContactService: vi.fn(async () => service) }))

import { getContact } from '../../src/routes/contacts'

describe('GET /api/v1/crm/contacts/:id', () => {
  beforeEach(() => vi.clearAllMocks())

  it('throws 404 when the contact does not exist', async () => {
    service.getContact.mockResolvedValue(null)
    await expect(getContact(new Request('http://x'), { id: 'missing' }, {} as any)).rejects.toMatchObject({ status: 404 })
  })
})
```

- Cover: input validation (bad bodies → 400), authorization branches (other user's record → 403/404), service logic, listeners (call the handler with a context object and assert the mutation), queue consumers and `scheduled` handlers ([queues.md](queues.md#local-development-and-testing), [schedules.md](schedules.md#local-testing)).
- Keep tests hermetic: no network, no real bindings, no dependency on test order.
- Then test in the running app (`dashnex dev`) as each role your feature supports (guest, user, admin) — module reviewers do the same.

The app itself has no unit-test setup by default; its gate is `dashnex check` (`tsc --noEmit` + migrations).

## Check, push, deploy, observe

```bash
dashnex check                     # install, linked modules (install/build/test), tsc --noEmit, db migrate
dashnex app push                  # runs check, uploads changes, offers to deploy
dashnex app deploy                # builds and deploys the pushed code, runs pending migrations
dashnex app tail --level warn     # live logs of the deployed worker
```

- `app push` uploads only what you changed since the last sync and deletes remote files your folder no longer has (it lists them and asks). It stops when someone else changed the app on DashNex — `dashnex app pull` first, resolve, push again. Use `--force` only after the user has seen its replace/delete list and agreed.
- Before `app pull`, commit or back up local work and run it interactively: unpushed edits are kept only while DashNex still has the version you last synced; on files changed on both sides `--yes` takes DashNex's version, and files deleted on DashNex are deleted locally even if you modified them.
- Full push/pull behaviour: [cli.md](cli.md#push-and-pull-sync-rules).
- Production migrations run automatically on deploy; don't run `db migrate --remote` by hand unless asked.
- Command reference: [cli.md](cli.md).

## Git and GitHub

- The app's source of truth on DashNex is updated with `dashnex app push` / `dashnex app pull`, not `git push`. You may keep the app folder in your own git repository as well; `.git` is never pushed to DashNex.
- `.github/`, `wrangler.jsonc`, `.dashnex*`, `.vinext`, `.wrangler`, `.dev.vars` and gitignored files never travel with `app push`; copies of gitignored files left on DashNex by older pushes are deleted by the next push. Pull never writes gitignored files (except `.env`, `wrangler.jsonc`, `.npmrc`) and never overwrites your session folder.
- A fresh `git clone` (or another machine) has no sync history: push then uploads your changes but deletes nothing on DashNex. Run `dashnex app pull` (interactively) in it first so later pushes sync deletions.
- Linked modules in `packages/` are pushed with the app as source (`packages/*/node_modules` and `packages/*/dist` are gitignored) and built during deploy.
- A module may live in its own git repository (e.g. on GitHub) cloned into `packages/<folder>`. `module init` gitignores the module's copied `.npmrc` — keep it that way.
- Never commit `.npmrc` with a token, `.dashnex/`, `.env.local`, `.dev.vars` or any secret.
- Modules are distributed only through the DashNex registry (`dashnex module submit`), never by publishing to npmjs.com or GitHub Packages.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `Unknown command: build` (or `db`, `router`, `bindings`, `env`) | Run inside the app folder, after `dashnex install`. |
| `Run this command in a DashNex Web application folder.` | `cd` to the folder with `dashnex.json`. |
| Module pages/routes missing after adding a module | `dashnex install` (or `dashnex build`), restart `dashnex dev`. |
| `Binding "X" is declared by both …` | Rename the binding in your module's `dashnex.json` (prefix with the module address). |
| `Connector calls are disabled: …` in dev | `dashnex login` in the app folder (session for the app's business), restart `dashnex dev`. |
| Command refuses: session is for another business | `dashnex switch <BUSINESS_ID>` or `dashnex login` inside the app folder. |
| `No DashNex registry token found (.npmrc)` | Deploy the app once, then `dashnex app pull`. |
| Push blocked: "Remote application has changes you don't have locally" | `dashnex app pull`, merge, push again. |
| Push says "Everything up to date" but the deploy lacks new files (e.g. a linked module) | CLI ≤ 0.9.8 after a pull: `dashnex update`, push again (the first push re-uploads every differing file). |
| Push lists files under `packages/*/dist/` or a removed module for deletion | Expected: leftovers of older pushes or a module you removed. Answer no if the module should still exist. |
| `app tail` won't start | Read the reason it prints (e.g. a revoked Cloudflare API token on a self-hosted app must be updated). |
| Stale build/cache weirdness | `dashnex app clear` (answer **no** to deleting the local database), then `dashnex install`. |
| Cron or queue never fires locally | `dashnex build`; check `./worker` export; trigger cron via `/cdn-cgi/local/scheduled?cron=…`. |
