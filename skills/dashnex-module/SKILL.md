---
name: dashnex-module
description: Build and ship a DashNex marketplace module end to end — reserve a namespace, `dashnex module init`, develop and link it inside an app, build, test, write the README, version it, declare peerDependencies and minAppVersion, `dashnex module submit`, respond to review, publish new versions. Use when creating a new DashNex module, preparing one for submission or a new release, or when asked how module development, versioning or the marketplace submission works.
metadata:
  author: dashnex
---

# DashNex module development

A module is an npm package (`@<namespace>/<address>`) that runs inside customers' DashNex apps. You
develop it in an app's `packages/<address>/` folder, submit it with the CLI, and DashNex reviews each
version before businesses can install it. For framework APIs use the `dashnex` skill; this skill covers
the module's lifecycle.

## Lifecycle at a glance

1. **Reserve** the module address in DashNex (developer account, accepted developer agreement).
2. **Create** it from an app root: `dashnex module init [address]` → `packages/<address>/`, linked into
   the app as `link:packages/<address>`.
3. **Develop** with `dashnex install && dashnex dev`; build the module with `pnpm build` in its folder.
4. **Test** the module's own tests, then the pages and flows in the running app.
5. **Document** it: README for businesses and developers.
6. **Self-review** with the `dashnex-module-review` skill and fix every "Fix:" finding.
7. **Submit**: bump the version, then `dashnex module submit <package>`.
8. **Review**: the version is approved or rejected with findings; fix, bump, submit again.

Details, commands and every error the CLI can return: [lifecycle.md](references/lifecycle.md).

## References

| Need | Read |
|---|---|
| Step-by-step lifecycle, CLI commands and their errors | [lifecycle.md](references/lifecycle.md) |
| Versions, `peerDependencies` vs `minAppVersion`, published files, submission statuses, changelog | [publishing.md](references/publishing.md) |
| What the README must contain | [readme.md](references/readme.md) |
| What reviews find most often, and how to avoid it | [common-problems.md](references/common-problems.md) |
| Module config, file layout, exports | [../dashnex/references/module-config.md](../dashnex/references/module-config.md) |
| Code rules reviewers apply | [../dashnex/references/style-guide.md](../dashnex/references/style-guide.md) |
| Marketplace rules beyond the style guide | [../dashnex-module-review/references/marketplace-rules.md](../dashnex-module-review/references/marketplace-rules.md) |

## Before every submit

- [ ] Version in `package.json` is higher than the last submitted one.
- [ ] Every platform API you use is covered by a `peerDependencies` minimum (`@dashnex/core`, `@dashnex/system`, …); modules the app may not have (`@dashnex/emails` for Automations, `@dashnex/contacts`, …) are optional peers; `@dashnex/api`/`@dashnex/mcp` need none (types come from `@dashnex/types`).
- [ ] `dashnex.minAppVersion` is valid semver.
- [ ] None of the [common review problems](references/common-problems.md) apply.
- [ ] Pages and API routes are under your namespace, and a public address outside it can be changed by the admin; names of events, MCP tools and automation steps start with it.
- [ ] No secret stored in plaintext; public entry points are rate limited.
- [ ] Personal data you keep about a contact is removed on `contacts.contact_deleted` (`erase` and `delete`) and moved on `contacts.contact_merged` ([events.md](../dashnex/references/events.md#erased-deleted-and-merged-contacts)); the README says what is removed and kept.
- [ ] English catalog has every UI string.
- [ ] Pages and page-specific listeners load on demand ([lazy-modules.md](../dashnex/references/lazy-modules.md)).
- [ ] README is complete ([readme.md](references/readme.md)) and matches the code.
- [ ] `pnpm build` and tests pass; the module works in a fresh app.
- [ ] The `dashnex-module-review` self-review has no open "Fix:" findings.
