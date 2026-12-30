# Module lifecycle

Every step from joining the Developers program to shipping new versions: what to do, which command
runs, what it does, and every error the CLI can stop with. Read it when starting a module, before
submitting, or when a `dashnex module` command fails.

## Contents

1. [Overview](#1-overview)
2. [Join the Developers program](#2-join-the-developers-program)
3. [Choose a namespace](#3-choose-a-namespace)
4. [Reserve a module name](#4-reserve-a-module-name)
5. [Deploy and pull the app](#5-deploy-and-pull-the-app)
6. [Create the module: `dashnex module init`](#6-create-the-module-dashnex-module-init)
7. [Develop](#7-develop)
8. [Test](#8-test)
9. [Self-review](#9-self-review)
10. [Submit: `dashnex module submit`](#10-submit-dashnex-module-submit) (or upload, then submit in the portal)
11. [Review and decision](#11-review-and-decision)
12. [Publish the listing](#12-publish-the-listing)
13. [New versions](#13-new-versions)

## 1. Overview

```
business.dashnex.com → Developers
  join program (agreement) → namespace → reserve @<namespace>/<address>
deploy the app (installs @dashnex/dev, adds the registry line for your namespace)
npm i -g dashnex → dashnex login → dashnex app pull
dashnex module init <package>        → packages/<address>/, linked into the app
develop: pnpm build (module) + dashnex install && dashnex dev (app)
test → self-review (dashnex-module-review skill) → README
dashnex module submit <package>      → build, publish to the registry, In review
   or: dashnex module upload <package>, then Submit on the module page
approved → publish the listing (Live)      rejected → fix, bump version, submit again
new version → bump → submit → approved → released automatically, or when you choose
```

All `dashnex module` commands run in the **app root** (the folder with `dashnex.json`), for the business
selected with `dashnex login` / `dashnex switch`. Developing happens through a business, not a personal
account.

## 2. Join the Developers program

On business.dashnex.com open **Developers**.

- Requirements: the business's app is **launched** and a **payment processor is enabled**
  (Money → Processing). Until then the page only shows the requirements.
- **Start building** → accept the **DashNex Developers Agreement**. Every `dashnex module` command and
  every submission checks that the current agreement version is accepted.

## 3. Choose a namespace

Your modules are published as `@<namespace>/<address>` (npm scope = namespace).

- One namespace per business, unique across DashNex. Chosen with the first reservation.
- Rules: lowercase letters, digits and single hyphens; 2–32 characters; no leading/trailing hyphen.
- Blocked: anything containing `dashnex` or starting with `dnx` (also with hyphens removed), platform
  words (`npm`, `node`, `nodejs`, `admin`, `api`, `official`, `support`, `security`, `system`,
  `internal`, `registry`, `root`, `www`), and the public npm scopes DashNex apps install from
  (`babel`, `cloudflare`, `types`, …) — an app maps your namespace to the DashNex registry, so such a
  scope would break every app that installs your module.
- It can be changed only while the business holds no live reservation in it. Once a name is reserved
  under it, it is fixed.
- Names reserved before namespaces existed keep `@dashnex/<address>` for life. No new names are
  reserved under `@dashnex/`.

The namespace is also your **URL and identifier prefix**: admin pages `/admin/<namespace>/…`, API routes
`/api/<namespace>/…`, event, MCP tool and automation names `<namespace>…`
([marketplace-rules.md](../../dashnex-module-review/references/marketplace-rules.md)).

## 4. Reserve a module name

Developers → **Reserve a name**:

| Field | Rules |
|---|---|
| Module address | `[a-z0-9]+(-[a-z0-9]+)*`, up to 64 characters (e.g. `marketing-101`). Unique within your namespace, and the full package name must not already exist on public npm (dependency-confusion protection). `@dashnex/` also has a locked list (`ecommerce`, `affiliate(s)`, `partnership(s)`, `dev`, …). Fixed once reserved. |
| Module name | Display name businesses see (e.g. "Marketing 101"). Fixed once reserved. |
| Licensing type | **Direct** (sold in the App Marketplace in DNX, default) or **Licensed** (sold from your own app's offers/checkout; buyers install from their Licensed tab). Changeable on the module page until the first version is submitted, then fixed. |

- A reservation fee in DNX is charged to the business's credit balance (shown before you confirm; no
  refund). Early businesses get their first reservation free.
- A reservation holds the name for **90 days**; **Extend** once for another 90 days (fee again).
- The clock **stops for good at the first submission** — review time and rejections never expire a name.
- A name with **only rejected versions** is released 90 days after its last rejection unless a version
  gets approved.
- Once a version is published, the name belongs to the business permanently.
- Limit: **4 unpublished names** per business (reserved, in review, rejected or approved, not yet
  published).

## 5. Deploy and pull the app

1. **Deploy the app** after the first reservation (App shows **Redeploy required**). The deploy installs
   `@dashnex/dev` — the hidden module that writes each install, renewal, refund and uninstall of your
   modules into your Contacts and emits `dev.module_installed`, `dev.module_renewed`,
   `dev.module_refunded`, `dev.module_uninstalled` — and writes the app's `.npmrc` with a registry line
   for your namespace. Redeploy again after the first reservation in a new namespace.
2. Install the CLI and get the app locally:

```bash
npm i -g dashnex          # Node 22+
dashnex login             # DashNex ID; --business <id> to skip the prompt
dashnex switch            # choose another business when you have several
dashnex app pull          # downloads the app, including .npmrc with the registry token
```

`.npmrc` maps `@dashnex` and your namespace to `https://npm.dashnex.com/` with a token bound to your
business. It is a secret: never commit it, never publish it, never paste it into an issue.

## 6. Create the module: `dashnex module init`

```bash
dashnex module init @acme/crm     # or a bare address: dashnex module init crm
dashnex module init               # one missing module → creates it; several → asks which
dashnex module init --all         # every reserved module that is not in packages/ yet
```

What it does:

1. Checks you are in an app root, logged in, the agreement is accepted, and the business holds at least
   one reservation (and the one you named).
2. Downloads the module template and extracts it into `packages/<address>/` (without `node_modules`,
   `dist`, `.git`, `coverage`).
3. `package.json`: `name` = `@<namespace>/<address>`, `description` = module name, `version` = `0.1.0`.
4. Rewrites template placeholders in `src/**/*.ts(x)`: the translation namespace `"template"` becomes the
   module key (`@acme/crm`; `crm` for `@dashnex/crm`), and the quoted paths `/template…` and
   `/api/template…` become `/<address>…` and `/api/<address>…`.
5. Copies the app's `.npmrc` into the module and adds `.npmrc` to the module's `.gitignore`.
6. Adds `"@acme/crm": "link:packages/crm"` to the app's `dependencies` (sorted).
7. Prints next steps. A failure removes the half-made `packages/<address>/`.

**After init, move the paths into your namespace.** Init produces `/<address>/page` and
`/api/<address>`; for a module outside `@dashnex/` review requires `/admin/<namespace>/…` and
`/api/<namespace>/…` (e.g. `/admin/acme/crm`, `/api/acme/crm`). Update `src/pages/index.tsx`,
`src/routes/index.ts` and the menu listener.

| Message | Cause → fix |
|---|---|
| `Run this command in a DashNex Web application folder.` | No `dashnex.json` in the current folder → `cd` to the app root. |
| `Please run 'dashnex login' to authenticate.` | Session missing/expired → `dashnex login`. |
| `Join the Developers program first: business.dashnex.com → Developers.` | Agreement not accepted (or a new version not yet accepted). |
| `Reserve a module name first: business.dashnex.com → Developers.` | No active reservation. |
| `@acme/crm isn't reserved by this business.` | Wrong name, wrong business (`dashnex switch`), or the reservation expired. |
| `You hold crm in two namespaces. Run the command with the full name: …` | Same address under `@dashnex/` and your namespace → pass the full package name. |
| `packages/crm already exists.` | Folder exists → nothing to do, or move it away first. |
| `All reserved modules already exist in packages/.` | Nothing left to create. |
| `Pass an address or --all in CI mode.` | Non-interactive run (`DASHNEX_CI=1`) with several candidates. |
| `No DashNex registry token found (.npmrc). Deploy your app once, then run 'dashnex app pull' …` | Warning: the module was created, but building/submitting needs the token → deploy, `dashnex app pull`. |
| `Could not reach DashNex API. Check your connection and try again.` | Network/API failure → retry. |

## 7. Develop

Framework APIs: the `dashnex` skill ([module-config.md](../../dashnex/references/module-config.md),
[development.md](../../dashnex/references/development.md)). Code rules:
[style-guide.md](../../dashnex/references/style-guide.md).

```bash
cd packages/crm && pnpm install && pnpm build && cd ../..   # build the module once
dashnex install && dashnex dev                              # install app deps, run the app
cd packages/crm && pnpm dev                                 # optional: rebuild on change (vite --watch)
```

- The app loads the module from `packages/<address>/dist` through the `link:` dependency. The dev
  server picks up client changes; **restart `dashnex dev` after server-side changes** (routes,
  listeners, models, services) and after new migrations (`dashnex db migrate`).
- Module scripts from the template: `build` (`vite build`), `dev` (`vite build --watch --mode
  development`), `test` (`vitest run`), `test:watch`.
- Before adding an npm package, check whether the app already ships it; platform libraries go in
  `peerDependencies` ([publishing.md](publishing.md#dependencies)).
- Keep the module in its own git repository if you like; `packages/<address>/.npmrc` is git-ignored.
- `dashnex app push` deploys your own app **with** the linked module; it first runs `dashnex check`,
  which installs, builds and tests every `link:`/`file:` module (the deploy server only installs the app
  root, so a module that doesn't build there is caught here).

## 8. Test

`dashnex module submit` installs and builds but **does not run tests**. Before submitting:

```bash
cd packages/crm && pnpm test && cd ../..
dashnex check            # tsc, linked modules (install, build, test), migrations
```

Then use the module in the running app: open every page, dialog, tab and empty/configured state, in light
and dark theme
and on mobile, logged in with the lowest role that can see each page. Check:

- every page and admin menu item works for each role it is meant for, and is hidden from the others;
- empty, not-configured and error states show real, translated text (no raw keys, no stack traces);
- saving with invalid input shows a clear message;
- a fresh app runs the migrations from zero.

## 9. Self-review

Run the `dashnex-module-review` skill on your module (it applies the same criteria as DashNex review),
fix every `Fix:` finding, and decide on the `Consider:` ones. Make sure the README is complete
([readme.md](readme.md)).

## 10. Submit: `dashnex module submit`

```bash
cd packages/crm && pnpm version patch && cd ../..    # every submission needs a higher version
dashnex module submit @acme/crm \
  --release-notes-file RELEASE_NOTES.md \
  --testing-notes-file TESTING_NOTES.md             # bare `crm` works when it's held in one namespace
```

Two ways to submit, with the same review:

- **From the CLI:** `dashnex module submit` builds, uploads and submits in one step.
- **From the portal:** `dashnex module upload` builds and uploads only (also while another version is in review).
  Then open the module page in Developers, press **Submit**, choose the version and check the notes.

Both commands take the notes, as text or from a Markdown file (up to 5,000 characters each, paths relative to the
folder you run the command in):

| Option | For |
|---|---|
| `--release-notes` / `--release-notes-file` | Buyers: what is new in this version. Needed before an update can be released; you can also add or edit them after approval, until the release. |
| `--testing-notes` / `--testing-notes-file` | DashNex only: where to look, steps and test accounts. Use test accounts made for the review, never real credentials. |

Notes can't be changed while the version is in review. Each version can be uploaded once and submitted once.

What it does, in order (a failure stops it there):

1. Checks app root, login, agreement and that the business holds the name.
2. Stops if a version of the module is **already in review** — before building, so nothing is published.
3. Checks `packages/<address>/package.json` exists, its `name` equals the reserved package name and it
   has a `version`.
4. Checks the version is **higher than the last submitted version** (of any status, rejected included).
5. Reads the registry and token for your namespace from the app's `.npmrc` and copies it into the module.
6. `pnpm install` (or `npm install`) and `pnpm run build` in the module folder.
7. Publishes with `npm publish --registry <registry> --tag review` — skipped when that version is
   already in the registry (e.g. a previous submit published it but the submission failed).
8. Sends the submission. On success: `Submitted @acme/crm v1.0.1 for review. Status: In review.`

| Message | Cause → fix |
|---|---|
| `@acme/crm v1.0.0 is already in review. Wait for the decision before submitting again.` | One version in review at a time. |
| `packages/crm not found. Run 'dashnex module init crm' first.` | Module folder missing. |
| `packages/crm/package.json must be named @acme/crm.` | `name` changed → restore it. |
| `packages/crm/package.json must have a version.` | Add `version`. |
| `Bump the version (run pnpm version patch in packages/crm) and submit again.` | Version not higher than the last submitted (CLI or server check). Build metadata (`1.0.0+x`) isn't accepted. |
| `No DashNex registry token found (.npmrc). Deploy your app once, then run 'dashnex app pull' and submit again.` | No token line for the registry in the app's `.npmrc`. |
| `Build failed.` | Install or build failed in the module folder → run them there and fix. |
| `Publishing @acme/crm v1.0.1 failed.` | `npm publish` failed (see npm output): e.g. 403 when the token's business doesn't hold the name. |
| `@acme/crm isn't reserved by this business.` | Server `not_reserved`: wrong business, or the name expired/was released. |
| `You hold crm in … namespaces. Run the command with the full name …` | Server `ambiguous_address`. |
| `Join the Developers program first: …` | Server `agreement_required` (a new agreement version must be accepted). |
| `@acme/crm@1.0.1 is not in the registry. Publish it first.` | Server `version_not_published`: publishing didn't land → run submit again. |
| `Use --release-notes or --release-notes-file, not both.` | Pass each note as text or as a file. |
| `The notes couldn't be saved. Add them when you submit the version.` | `module upload` uploaded the version without its notes → add them in the Submit window. |
| `Could not reach DashNex API. …` | Network/API failure → run submit again (an already-published version is not republished). |

Published versions are **immutable**: a version number can never be published twice, even after a
rejection. Always bump.

## 11. Review and decision

- The module shows **In review** on its Developers page. Submitted versions sit under the `review`
  dist-tag and are visible only to your business until approved.
- DashNex reviews security, the Developer Style Guide, marketplace rules, the README and the running UI
  (criteria: the `dashnex-module-review` skill). Each issue comes as a numbered item with Location, Issue
  and **Fix** (must change) or **Consider** (suggestion).
- The business owner gets an email with the decision:
  - **Approved** — possibly with notes from the reviewer (advice that blocks nothing; shown on the module
    page too). A first version becomes public in the registry now, an update when it is
    released ([New versions](#13-new-versions)).
  - **Rejected** — the module page shows "Version x was rejected", the issues in full with a copy button
    (paste them into your AI agent), and any reviewer screenshots for 30 days.
- To resubmit: fix every issue → `pnpm version patch` in the module folder → `dashnex module submit`.

## 12. Publish the listing

You can prepare the listing before the first approval, so the module is ready to go live. After the first approval
the module is **Approved** with a **Publish** panel:

| Field | Rule |
|---|---|
| Icon | Business logo by default, or a custom square PNG/JPEG/WebP, at least 512×512, up to 2 MB. |
| Description | One line, 1–160 characters — what buyers see in the App Marketplace. |
| Full description | Markdown, up to 5,000 characters — optional. |
| Images | Up to 8 desktop or phone screenshots — optional. |
| Pricing (Direct) | **Free**, or **Paid**: price in DNX (≥ 1) and billing **One time / Monthly / Yearly**. |
| Visibility (Licensed) | **Public** (listed with an Order link to your sales page) or **Private** (not listed). |
| Offer IDs (Licensed) | At least one Offer or Bump ID from your app's offers; each ID belongs to one module. |
| Support | Support email and/or an `https://` support page — at least one. |
| Documentation | `https://` link to a page explaining how to use the module — required. |
| Sales page | `https://` link — optional; required for Licensed · Public. |

**Publish** → **Live**: the module is in the App Marketplace (Direct, and Licensed · Public). Listing
edits apply immediately; price changes apply to new installs only. **Unpublish** removes it from the
marketplace; existing installs keep working and still receive approved updates. **Publish again** needs
no new review.

## 13. New versions

1. Change the code, update README and CHANGELOG, raise `peerDependencies` minimums for new platform APIs.
2. Bump: `pnpm version patch|minor|major` in the module folder ([publishing.md](publishing.md#versions)).
3. `dashnex module submit <package>` (or upload and submit in the portal), with release notes — the same review as
   the first version.
4. While it is reviewed, the live version stays on sale; the page shows e.g. **Live · v1.0.1** and
   **v1.1.0 In review** (or Rejected — the live version is not affected).
5. On approval, **Release after approval** (module page → Listing) decides what happens:
   - **Automatic** — the version goes live at once. Without release notes it waits and goes live when you save them.
   - **Manual** — the version waits as **Approved**. Press **Release now**, or choose a date and it goes live by itself.
   New modules start on Manual; modules published before December 30, 2026 stay on Automatic until you change it.
6. Once released, new installs get the version; existing installs see **Update** on the module and get it with their
   next app redeploy. Until then buyers keep the current live version.

Statuses, versions and release notes: [publishing.md](publishing.md).
