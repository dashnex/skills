# DashNex Skills

Agent skills for building on [DashNex](https://dashnex.io): the full framework documentation, the
module development lifecycle, and the marketplace review criteria. They work with any agent that
loads `SKILL.md` skills (Claude Code, Codex, Cursor and others).

| Skill | Use it for |
|---|---|
| [`dashnex`](skills/dashnex/SKILL.md) | Writing code in a DashNex app or module: routes, pages, UI, database, events, auth, MCP, External API, Automations, bindings, CLI, style guide |
| [`dashnex-module`](skills/dashnex-module/SKILL.md) | Creating a marketplace module and shipping it: `module init`, develop, version, README, `module submit` |
| [`dashnex-module-review`](skills/dashnex-module-review/SKILL.md) | Reviewing a module (or self-reviewing before submit) against the marketplace requirements |

Each skill is self-contained: `SKILL.md` routes the agent to the file it needs in `references/`.
Nothing is fetched at runtime.

## How they get installed

You normally don't install them yourself — the DashNex CLI does:

- `dashnex app pull` installs the newest compatible release into the app (`.agents/skills/` and `.claude/skills/`).
- `dashnex module init` installs it into the new module folder.
- `dashnex dev`, `dashnex install` and `dashnex update` check for a newer release (at most once a day) and update it.
- `dashnex skills install` adds them to an app or module folder; `dashnex skills update` updates them now.
- Set `DASHNEX_SKILLS=off` to turn off the automatic installs and checks (they are also off in CI).

Installed folders carry a `skill.json` with the release version. They are managed by the CLI: don't edit
them (local edits stop automatic updates until you run `dashnex skills update --force`).

Without the CLI: `npx skills add dashnex/skills`.

## Repository layout

```
skills/<name>/SKILL.md        entry point: when to use, rules, task → reference table
skills/<name>/references/     the documentation, one topic per file
skills-manifest.json          release version, minimum @dashnex/core, skills in the bundle
scripts/lint.mjs              frontmatter, size, links, no private content
scripts/build.mjs             dist/dashnex-skills-<version>.tgz (+ .sha256)
scripts/index.mjs             INDEX.md for pre-2.0 installs that fetch docs from main
```

## Contributing

1. Edit a file under `skills/<name>/references/` (or add one and link it from that skill's `SKILL.md`).
   Verify names, signatures and versions against the `@dashnex/*` source — the code is the truth.
2. **Rules come first in the `dashnex` skill.** A review may only enforce what authors can read there. To
   add or change a review rule, document it in `skills/dashnex/references/` (or `dashnex-module` for README
   and publishing rules), then add how to check it and its severity to `dashnex-module-review`, with a link.
   Whenever you change a reference, read what `dashnex-module-review` says about the same topic and bring
   both in line: the source code decides which one is right.
3. `node scripts/lint.mjs` and `node scripts/index.mjs` (regenerates `INDEX.md`, which skill installs
   older than v2.0.0 still fetch from `main` — never delete it or the paths it lists).
4. Open a PR. Merging to `main` does **not** reach users.

This repository is public: no secrets, internal hosts, private repository links or personal data.

## Releasing

1. Bump `version` in `skills-manifest.json` (semver: patch for fixes, minor for new topics, major for
   restructures); raise `minCore` only when the docs require a newer `@dashnex/core`.
2. Merge, then tag: `git tag v2.1.0 && git push origin v2.1.0`.
3. The Release workflow lints, builds and publishes the GitHub release. The CLI picks it up on the next
   pull, init, or daily check.
