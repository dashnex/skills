# DashNex CLI

Every `dashnex` command, its arguments and flags (as implemented in `@dashnex/cli` 0.9.10 and the modules that add commands), plus how a module adds its own CLI commands. Read before running or recommending any `dashnex` command.

## Contents

- [Install, update, global options](#install-update-global-options)
- [Where commands come from](#where-commands-come-from)
- [Sessions and environments](#sessions-and-environments)
- [Account: login, logout, switch, whoami](#account-login-logout-switch-whoami)
- [Application commands: app create / pull / push / deploy / status / tail / clear / delete](#application-commands)
- [Push and pull sync rules](#push-and-pull-sync-rules)
- [Project commands: install, dev, check, build, bindings, router, env, postinstall](#project-commands)
- [Database, i18n, UI](#database-i18n-ui)
- [Secrets](#secrets)
- [Module commands: module init / submit](#module-commands)
- [Common workflows](#common-workflows)
- [Adding CLI commands to a module](#adding-cli-commands-to-a-module)
- [Rules for agents](#rules-for-agents)

## Install, update, global options

```bash
npm install -g @dashnex/cli    # also published as the package `dashnex`; needs Node.js >= 22
dashnex update                 # reinstall the latest stable CLI with the same npm/pnpm and package name
dashnex version                # or: dashnex -V / --version
dashnex                        # list every available command (CLI + installed modules)
dashnex <command> --help
```

| Global | Effect |
|---|---|
| `--ci` | Accepted by every command. No spinners, no prompts; commands that need an answer fail or use the documented default. |
| `DEBUG=1 dashnex …` | Verbose output (module discovery, HTTP calls). |
| `DASHNEX_TOKEN=<token>` | Headless session for pipelines; takes precedence over the settings file, never refreshed. |
| `APPLICATION_ENV=qa` | Talk to DashNex QA services instead of live (also read from `.env`, then `.env.production`). |
| `DASHNEX_DIR=<dir>` | Use another session folder instead of `.dashnex`. |

`dashnex update` refuses to overwrite linked or source checkouts, downloads the new version first, and restores the previous one if installing fails (since 0.9.5).

## Where commands come from

The CLI registers its own commands, then loads `CliCommandConfig[]` from every package in the app's `node_modules` that has a `dashnex.json`, from linked modules and from the app itself. Many everyday commands therefore exist **only inside an app folder after `dashnex install`**:

| Command | Provided by |
|---|---|
| `version`, `update`, `login`, `logout`, `switch`, `whoami`, `dev`, `check`, `install`, `app *`, `secrets *`, `module *` | `@dashnex/cli` |
| `build`, `bindings`, `db *`, `router`, `env`, `i18n *` | `@dashnex/core` |
| `postinstall` | `@dashnex/system` |
| `ui add`, `ui remove` | `@dashnex/ui` |

`Unknown command: build` outside an app folder (no `dashnex.json`) or before `dashnex install` is expected.

## Sessions and environments

- The session lives in `.dashnex/settings.json`; commands use the nearest one, searching the current folder and then each parent. An app folder with its own `.dashnex/` has its own session. `.dashnex*` folders are gitignored and never pushed or pulled.
- Inside an app, the session must belong to the app's `BUSINESS_ID` (and `APPLICATION_ID` where relevant) from `.env.production` / `.env.development` / `.env`. `app push`, `app deploy`, `app delete`, `app pull`, `app tail`, `secrets`, the `module` commands and module commands that use the session (e.g. `db migrate --remote`) refuse to run for another business; `whoami` and `app status` only warn.
- `"cli": { "sessionPerEnv": true }` in the app's `dashnex.json` keeps separate sessions and push state per environment in `.dashnex/qa/` and `.dashnex/live/`. On a git branch named `qa` or `live`, `login`, `app push` and `app deploy` stop when the folder resolves to the other environment.

## Account: login, logout, switch, whoami

| Command | Arguments / flags | Does |
|---|---|---|
| `dashnex login` | `--business <id>` select a business; `--no-browser` print the URL instead of opening it; `--code [code]` finish a started sign-in with the code from the browser | Signs in through DashNex ID in the browser; you paste back a one-time code (valid 10 min). Inside an app it selects the app's `BUSINESS_ID`. |
| `dashnex logout` | — | Removes the session from the settings file and prints its path. |
| `dashnex switch [businessId]` | without id: pick from a list | Switches business using the saved DashNex ID session (no new sign-in). |
| `dashnex whoami` | — | Prints business (with ID), user and session file. |

Sign-in, codes and passwords are for the human to enter. An agent must not complete `login` on the user's behalf; ask the user to run it.

## Application commands

Run in the application folder (the one with `dashnex.json`), except `create` and `pull`.

| Command | Arguments / flags | Does |
|---|---|---|
| `app create` | `-t, --template <name@ref>` (default `webapp-base@live`); `--subdomain <sub>` (non-interactive); `--pull` / `--no-pull` | Creates the business's application on DashNex and offers to pull it. |
| `app pull [folder]` | `[folder]` target (prompts, default `.`); `-y, --yes` no prompts, no follow-up commands | Downloads only files that differ from your folder and syncs deletions, following the [sync rules](#push-and-pull-sync-rules). Writes the platform-generated `.env`, `wrangler.jsonc` and `.npmrc`, sets up the local connector session, then (interactive only) offers install → `db migrate` → `dev`. |
| `app push` | `--deploy` / `--no-deploy`; `--no-check` skip checks; `-f, --force` push even if DashNex has changes you lack (lists them and asks); `-y, --yes` no push prompts | Runs `dashnex check`, uploads the files you changed since the last sync, deletes remote files your folder no longer has (asks first), then offers to deploy. Stops when someone else changed the app on DashNex since your last sync unless `--force`. See [sync rules](#push-and-pull-sync-rules). |
| `app deploy` | — | Builds and deploys **what was last pushed** on DashNex, streaming progress; applies pending migrations from all modules and the app; prints the app's real address (custom domain, `*.workers.dev` for self-hosted, … since 0.9.10). |
| `app status` | — | Business, application ID, status, URL (real address since 0.9.10), session file. |
| `app tail` | `--level <log\|info\|warn\|error\|debug>` minimum level; `--filter <regex>`; `--debug` also enable `DEBUG=1` on the worker | Streams live logs of the deployed worker until Ctrl+C. If it cannot start, prints the platform's reason (e.g. the app's Cloudflare API token was revoked and must be updated) since 0.9.10. With `--debug`, `DEBUG` is removed from the worker again when tail stops: on Ctrl+C, and since 0.9.12 also when the terminal closes or the process gets SIGTERM/SIGHUP; if that fails it prints `dashnex secrets delete DEBUG` to run by hand. |
| `app clear` | `-y, --yes` no prompts | Deletes `node_modules` (incl. Vite cache), `src/dashnex` and `dist`; asks separately before deleting the local database (`.wrangler`). With `-y`/`--ci` the local database is **kept**. Without a terminal and without `-y` it fails instead of doing nothing. |
| `app delete` | `-y, --yes` skip confirmation | Deletes the application from DashNex. Irreversible. |

`package.json` script `deploy` is `dashnex app push --deploy`.

## Push and pull sync rules

DashNex keeps its own copy of the app's files; `app push` and `app pull` keep it in step with your folder (since 0.9.7; use ≥ 0.9.9, earlier versions could skip or delete unpushed files — `dashnex update`). Both use the **sync history** in `.dashnex/sync.json` (`.dashnex/<qa|live>/` with `sessionPerEnv`, or under `DASHNEX_DIR`): the commit last synced and the files that were identical on both sides then. Never delete or copy `.dashnex/` between folders.

What travels:

| Paths | Push | Pull |
|---|---|---|
| Gitignored files (e.g. `dist/`, `packages/*/dist/`) | Never uploaded; copies already on DashNex are **deleted** (leftovers from old pushes) | Never written |
| `.dashnex*`, `.git`, `.vinext`, `.wrangler`, `.dev.vars` | Never | Never (session files are never overwritten) |
| `wrangler.jsonc`, `wrangler.toml`, `.github` | Never uploaded, never deleted | `wrangler.jsonc` written |
| `.env`, `.npmrc` (server-managed) | Never deleted; DashNex rewriting them on deploy never blocks a push | Always written, even when gitignored (`.npmrc` since 0.9.8) |

**Push**

1. Uploads only files you changed since the last sync (and files never synced). A file still at its last-synced version is not uploaded, so push never reverts a teammate's change to a file you didn't touch.
2. If someone changed files on DashNex since your last sync, push stops: `Remote application has changes you don't have locally` — run `app pull` first.
3. `--force` prints what will happen — files where their version is replaced by yours (you both changed them), files deleted (you deleted them), files kept (only they changed or added them) — and asks `Push anyway?` (default **no**). `--yes`/`--ci` skip that question.
4. Every remote file your folder lacks is deleted — a removed module or ignored folder shows as one line (`packages/sparetext/ (161 files)`). It asks first (default yes; answering no pushes without deletions); `--yes`/`--ci` delete without asking. Never deleted: files a teammate added since your sync, server-managed files, and — in a folder with **no sync history** (fresh `git clone`, another machine) — anything at all (it reports the files it left).
5. Writes new sync history, then the deploy question (`--deploy`/`--no-deploy`; `--ci` skips deploy unless `--deploy`; `--yes` does not answer it). The upload is capped at 100 MB zipped.

**Pull**

1. New remote files are written; identical ones are skipped.
2. A file you changed and haven't pushed is **kept** when DashNex still has the version you last synced (even with `--yes`); listed as `kept (not pushed yet)` — the next push uploads it.
3. A file changed on both sides (or any differing file when there is no trusted history) shows a side-by-side diff and asks `Overwrite?` (`y` default / `n` / `a` all / `s` skip all). **`--yes`/`--ci` overwrite your version.**
4. A file you deleted and haven't pushed stays deleted; if DashNex changed it since, pull asks whether to restore theirs (`--yes` restores it and lists the files).
5. A file deleted on DashNex is deleted locally only if it was in the sync history; each is asked (`has local changes!` warns you), **`--yes` deletes them all, including ones you modified**. Files that exist only in your folder are never deleted. With no history nothing is deleted; the files are listed.
6. Writes sync history recording only files identical on both sides, so unpushed work still counts as yours.

History written by CLI ≤ 0.9.8 is not trusted: the first push uploads every file that differs from DashNex and the first pull deletes no local files; both then save fresh history.

## Project commands

| Command | Arguments / flags | Does |
|---|---|---|
| `dashnex install` | — | `pnpm install` (preferred) or `npm install --legacy-peer-deps`. The app's `postinstall` runs `dashnex postinstall && dashnex build`. |
| `dashnex dev` | `-p, --port <port>` (else `PORT`, else 3000); `-H, --host <host>` (else `HOST`; `0.0.0.0` in Docker); `--https` trusted local certificate via mkcert (falls back to HTTP) | Runs the app's `dev` script. Linked modules are served from their `src/`. Starts a local token endpoint so connector bindings (AI, email, …) work — those calls are real and billed. |
| `dashnex check` | — | In order, stopping at the first failure: dependency install; every linked module (`link:`/`file:`): folder exists, its install, `build` script, `test` script with `CI=true`; `tsc --noEmit`; `db migrate` (when available). `app push` runs it unless `--no-check`. |
| `dashnex build` | `-o, --output <dir>` (default `src/dashnex`) | Regenerates the module registry: `client.tsx`, `server.ts`, `worker.ts`, `pages.ts`, `dashnex.css`; copies module `public/` assets. Fails on duplicate binding names. |
| `dashnex bindings` | `--json` | Bindings (and `schedules`) merged from the app and all modules. |
| `dashnex router` | — | All registered routes and pages. |
| `dashnex env` | — | Prints **all** environment variables, secrets included — never paste its output anywhere. |
| `dashnex postinstall` | — | Applies compatibility patches to third-party packages (run by `postinstall`). |

## Database, i18n, UI

Details in [database.md](database.md) and [localization.md](localization.md).

| Command | Arguments / flags |
|---|---|
| `db create` | `--remote` |
| `db migrate` | `--remote` (deploy already migrates production) |
| `db rollback` | `--steps <n>` (default 1); `--module <name>`; `--name <module:file>`; `--remote` — reverts TypeScript migrations via `down()` |
| `db execute [db]` | `[db]` binding (default `CORE_DB`); `--command <sql>` or `--file <path>`; `--local` (default) / `--remote`; `--json` |
| `db export [db]` | `--output <path>` (required); `--local` (default) / `--remote` |
| `i18n check` | `--json`, `--all` (include modules), `--show-fallback`, `--locale <code>` |
| `i18n scan` | `--json`, `--all`, `--module <name\|app>`, `--max <n>` (default 20) |
| `ui add [name]` / `ui remove [name]` | `--cwd <path>` — add a shadcn registry component / remove an ejected one |

## Secrets

Worker secrets of the **deployed** app (read in code with `(await getEnv()).NAME`; see [bindings.md](bindings.md#environment-variables-and-secrets)).

| Command | Arguments / flags |
|---|---|
| `secrets list` | — (names only) |
| `secrets set [name] [value]` | or `--name <name>` / `--value <value>`; prompts for missing ones (value masked). In `--ci` both are required. |
| `secrets delete [name]` | or `--name <name>` |

Names DashNex manages for connectors are refused. Values passed as arguments land in shell history — prefer the masked prompt. Secret values come from the user; an agent never invents or types real keys.

## Module commands

Run in the application folder. Full flow: [../../dashnex-module/references/lifecycle.md](../../dashnex-module/references/lifecycle.md).

| Command | Arguments / flags | Does |
|---|---|---|
| `module init [address]` | `crm` or `@acme/crm`; `--all` create every reserved module missing from `packages/`; `--ci` (then pass an address or `--all` when several are missing) | Needs a module name reserved in the Developers program. Creates `packages/<address>` from the module template, sets the package name `@<namespace>/<address>`, rewrites the template's translation namespace and `/template` paths, copies the app's `.npmrc` (gitignored), adds `"@<namespace>/<address>": "link:packages/<address>"` to the app's `dependencies`. |
| `module upload <package>` | `@acme/crm` (bare `crm` when held in one namespace); `--release-notes <text>` or `--release-notes-file <path>`; `--testing-notes <text>` or `--testing-notes-file <path>`; `--ci` | Installs, builds and uploads a new version **without** submitting it; the developer submits it on the module page in the portal. Works while another version is in review. A version can be uploaded only once. |
| `module submit <package>` | `@acme/crm` (bare `crm` when held in one namespace); the same notes options and `--ci` | Checks the reservation, that no version is in review and that `version` is higher than the last submitted; installs and builds the module, publishes it to the DashNex registry under the `review` dist-tag (skips if that version exists), and submits it for review. `latest` moves only after approval, for an update when it is released. Does **not** run tests — run `pnpm test` (or `dashnex check`) first. |

All need the app's `.npmrc` with the registry token: deploy the app once, then `dashnex app pull`.

## Common workflows

```bash
# New app
dashnex login && dashnex app create            # then accept the pull prompt
dashnex install && dashnex db migrate && dashnex dev

# Existing app on a new machine
dashnex login
dashnex app pull my-app && cd my-app           # or accept the install/migrate/dev prompts

# Ship
dashnex app push --deploy                      # check → push → deploy
dashnex app tail --level warn                  # watch the deployed worker

# Module
dashnex module init crm
cd packages/crm && pnpm install && pnpm test && cd ../..
dashnex install && dashnex dev
dashnex module submit @acme/crm
```

## Adding CLI commands to a module

Types come from `@dashnex/types` (old names `DashnexCliCommand` / `DashnexCliCommandConfig` no longer exist):

```ts
interface CliCommand { execute: (options: any) => Promise<void> }

interface CliCommandConfig {
  name: string
  description: string
  options?: CliOption[]          // { flags: '-l, --limit <n>', description, defaultValue? }
  arguments?: CliArgument[]      // { name, description, required?, defaultValue? }
  subcommands?: CliCommandConfig[]
  handler: CliCommand
}

interface CliCommandContext {    // injected as options.context (optional: older CLIs don't inject it)
  auth: { getSession: () => Promise<CliSession | null> } // { token, businessId, userName? }; refreshes; checks business
  businessApiBase: string
}
```

```ts
// src/commands/sync.ts
import type { CliCommand, CliCommandContext } from '@dashnex/types'
import chalk from 'chalk'

interface SyncOptions { contactId?: string; dryRun?: boolean; context?: CliCommandContext }

export class CrmSyncCommand implements CliCommand {
  async execute({ contactId, dryRun, context }: SyncOptions) {
    const session = await context?.auth.getSession()
    if (!session) return // not signed in (the CLI prints "run 'dashnex login'" and usually exits itself)
    console.log(chalk.green(`Syncing ${contactId ?? 'all contacts'}${dryRun ? ' (dry run)' : ''}`))
  }
}
```

```ts
// src/commands/index.ts — default export of CliCommandConfig[]
import type { CliCommandConfig } from '@dashnex/types'
import { CrmSyncCommand } from './sync.js'

const commands: CliCommandConfig[] = [
  {
    name: 'crm',
    description: 'CRM module tools',
    handler: { execute: async () => {} }, // groups print their help
    subcommands: [
      {
        name: 'sync',
        description: 'Sync contacts with the provider',
        handler: new CrmSyncCommand(),
        arguments: [{ name: 'contactId', description: 'Only this contact' }],
        options: [{ flags: '--dry-run', description: 'Show what would change' }],
      },
    ],
  },
]

export default commands
```

Run it: `dashnex crm sync c_123 --dry-run`.

How the CLI loads and calls it:

- **Linked** modules (`link:`/`file:` in the app's `package.json`): `src/commands/index.ts` (loaded with jiti, no build needed), falling back to `dist/commands/index.js`. **Installed** modules: `dist/commands/index.js`. The app's own commands: `dist/commands/index.js`, then `src/commands/index.ts`.
- The template's Vite build does **not** emit `dist/commands/index.js` by itself. Add the entry, or your published command disappears: `lib.entry: { server, client, 'commands/index': resolve(import.meta.dirname, 'src/commands/index.ts') }` (as `@dashnex/core` and `@dashnex/ui` do).
- `execute(options)` receives commander's options in camelCase (`--dry-run` → `dryRun`, `--no-color` → `color: false`), each positional under its `arguments[].name`, parent options merged in, `ci` when `--ci` was given, and `context`.
- Commands run in **Node.js in the user's terminal**, not in the worker: no request, no `getBinding()`. Use `context.auth.getSession()` + `context.businessApiBase` for authenticated DashNex API calls; never read `.dashnex/settings.json` yourself.
- Load errors are swallowed (visible with `DEBUG=1`), so a broken `commands/index` makes your commands silently vanish.

Rules:

- **Namespace command names** with your module address (`crm`, `crm sync`). A name that duplicates an existing command (e.g. `build`, `sync`) makes the CLI fail at startup (`cannot add command … as already have command …`) for every command in that app.
- Keep `src/commands/index.ts` free of heavy or browser imports; it is imported on **every** `dashnex` invocation.
- Validate input, print clear messages with `chalk`, `process.exit(1)` (or throw) on failure. Honour `--ci`: never prompt when `options.ci` or `process.env.DASHNEX_CI === '1'`.
- Destructive commands need a confirmation prompt and a `-y, --yes` flag.

## Rules for agents

- Read-only and local commands are safe to run: `whoami`, `app status`, `bindings`, `router`, `check`, `build`, `install`, `dev`, `db migrate` (local), `i18n check/scan`, `app tail`.
- Ask the user before: `app push`, `app deploy`, `module upload`, `module submit` (they publish), `--remote` database commands, `secrets set/delete`, `app pull` into a folder with local changes, `app push --force`, `app clear`, and always before `app delete`.
- Don't lose work: commit or back up local changes before `app pull`; never run `app pull --yes` (or `--ci`) in a folder with unpushed edits — it overwrites files changed on both sides and deletes remotely deleted files you modified. Run pull interactively and show the user each diff.
- On `Remote application has changes you don't have locally`, run `app pull`, not `--force`. Use `--force` only after showing the user its replace/delete list and getting a yes; never combine `--force --yes` on your own.
- Read push's deletion list before confirming: a module folder you didn't mean to remove means it is missing locally — answer no.
- Never edit `src/dashnex/*`, `.env` or `wrangler.jsonc` — rerun `dashnex build` / `dashnex app pull`.
- After changing `dashnex.json`, `package.json` dependencies, or adding a module: `dashnex install` (runs `build`), then restart `dashnex dev`.
