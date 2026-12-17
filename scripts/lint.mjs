#!/usr/bin/env node
/**
 * Checks every skill listed in skills-manifest.json:
 *  - SKILL.md frontmatter: `name` matches the folder, kebab-case ≤ 64 chars; `description` 1–1024 chars
 *  - SKILL.md ≤ 500 lines; references over 100 lines have a "## Contents" section
 *  - every relative Markdown link resolves (inside a skill and across sibling skills)
 *  - every file under references/ is linked from somewhere in the bundle
 *  - nothing private leaks into this public repo (local paths, private repo links, secrets)
 *
 *   node scripts/lint.mjs          → exit 1 with one line per problem
 */
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "skills-manifest.json"), "utf8"));
const problems = [];
const report = (file, message) => problems.push(`${relative(root, file)}: ${message}`);

const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
if (!SEMVER.test(manifest.version ?? "")) report(join(root, "skills-manifest.json"), "version is not semver");
if (!SEMVER.test(manifest.minCore ?? "")) report(join(root, "skills-manifest.json"), "minCore is not semver");

const FORBIDDEN = [
  [/\/Users\/[^/\s]+\//, "local absolute path"],
  [/~\/work\b/, "local path"],
  [/github\.com\/dashnex\/(?!skills\b)[\w.-]+/, "link to a DashNex repository other than dashnex/skills"],
  [/\.wiki\b/, "link to the private wiki"],
  [/\b(sk-ant-|ghp_|gho_|github_pat_|xox[bp]-)[A-Za-z0-9_-]{8,}/, "token-like string"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "private key"],
];

const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });

const frontmatter = (text) => {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!match) return null;
  const fields = {};
  for (const line of match[1].split("\n")) {
    const kv = /^([a-zA-Z_-]+):\s*(.*)$/.exec(line);
    if (kv) fields[kv[1]] = kv[2].replace(/^["']|["']$/g, "");
  }
  return fields;
};

const linked = new Set();
const allFiles = [];

for (const skill of manifest.skills) {
  const dir = join(root, "skills", skill);
  const skillFile = join(dir, "SKILL.md");
  if (!existsSync(skillFile)) {
    report(dir, "missing SKILL.md");
    continue;
  }
  const text = readFileSync(skillFile, "utf8");
  const fm = frontmatter(text);
  if (!fm) report(skillFile, "missing YAML frontmatter");
  else {
    if (fm.name !== skill) report(skillFile, `name "${fm.name}" does not match folder "${skill}"`);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(fm.name ?? "") || fm.name.length > 64) report(skillFile, "name must be kebab-case, ≤ 64 chars");
    if (!fm.description) report(skillFile, "missing description");
    else if (fm.description.length > 1024) report(skillFile, `description is ${fm.description.length} chars (max 1024)`);
  }
  const lines = text.split("\n").length;
  if (lines > 500) report(skillFile, `${lines} lines (max 500) — move detail into references/`);
  allFiles.push(...walk(dir));
}

for (const file of allFiles) {
  if (!file.endsWith(".md")) continue;
  const text = readFileSync(file, "utf8");
  const lines = text.split("\n");

  if (file.includes("/references/") && lines.length > 100 && !/^## Contents\b/m.test(text)) {
    report(file, `${lines.length} lines without a "## Contents" section`);
  }

  // Links outside fenced code blocks.
  let fenced = false;
  lines.forEach((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    for (const [pattern, label] of FORBIDDEN) {
      if (pattern.test(line)) report(file, `line ${index + 1}: ${label}`);
    }
    if (fenced) return;
    for (const [, target] of line.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      if (/^(https?:|mailto:|#)/.test(target)) continue;
      const path = resolve(dirname(file), decodeURI(target.split("#")[0]));
      if (!existsSync(path)) report(file, `line ${index + 1}: broken link ${target}`);
      else linked.add(path);
    }
  });
}

for (const file of allFiles) {
  if (file.includes("/references/") && !linked.has(file)) report(file, "not linked from any skill file");
}

if (problems.length) {
  console.error(problems.join("\n"));
  console.error(`\n${problems.length} problem(s)`);
  process.exit(1);
}
console.log(`OK — ${manifest.skills.length} skills, ${allFiles.length} files, v${manifest.version}`);
