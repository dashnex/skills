---
name: dashnex-module-review
description: Review a DashNex marketplace module against the marketplace requirements — security (outgoing requests, entry points, secrets, data scope, dependencies, privacy), the Developer Style Guide, marketplace rules (namespace, minAppVersion, translations, platform libraries, events), README completeness, and External API / MCP / Automations opportunities — and write a severity-sorted report. Use before `dashnex module submit` to self-review a module, when reviewing someone else's module or a module diff, or when asked whether a module will pass review.
metadata:
  author: dashnex
---

# DashNex module review

Every module version is reviewed before businesses can install it. This skill applies the same criteria
so authors can fix problems before submitting and reviewers get consistent results.

## Hard rules

- **Read only.** Never install, import, require or run code from the module under review (it may be
  someone else's code). Read source, or compiled `dist/` when that is all there is.
- **Only ask for what the module's developer controls** — their package, not `@dashnex/*` or the app.
- **Code is the truth.** README and comments are compared with it, never trusted over it.

## Process

1. **Scope.** Identify the package, version and what changed since the previous version (diff when
   available — look hardest at changed code, but report pre-existing issues too, marked "pre-existing").
2. **Understand the module.** List its pages, routes, MCP tools, listeners, schedules, queues, tables,
   settings and outside services. This list drives every check below.
3. **Security** — [security.md](references/security.md): contact data, egress table, ingress table,
   findings. A module that keeps personal data about contacts must clean it up on
   `contacts.contact_deleted` (erase and delete) and move it on `contacts.contact_merged`
   ([section 10](references/security.md#10-contact-erasure-and-deletion)).
4. **Style guide** — [style-checklist.md](references/style-checklist.md) walking
   [style-guide.md](../dashnex/references/style-guide.md) section by section.
5. **Marketplace rules** — [marketplace-rules.md](references/marketplace-rules.md).
6. **Integrations** — [integrations.md](references/integrations.md): propose External API, MCP and
   Automations where they add value, or write "not needed — <reason>".
7. **README** — [readme.md](../dashnex-module/references/readme.md): one `docs` finding covering every gap.
8. **Report** — [report-format.md](references/report-format.md): severity-sorted findings with fixes.

When you have subagents, run steps 3 and 4 in parallel, each with its reference file as its checklist.

## Verdict

One of: **approve** (nothing to fix), **approve after fixes** (only medium/low "Fix:" items the
developer can fix in the next version), **review carefully** (an uncertain critical/high finding a
human must confirm), **reject** (confirmed critical/high). "Consider:" suggestions and `integration` findings never lower the verdict.
Before reporting any critical or high finding, open the cited file and line and confirm it.

## For authors

Run this skill on your own module before `dashnex module submit`, fix every "Fix:" finding, then submit.
Lifecycle and submit commands: the `dashnex-module` skill.
