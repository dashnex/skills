#!/usr/bin/env node
/**
 * Builds the release bundle the DashNex CLI installs:
 *
 *   dist/dashnex-skills-<version>.tgz         skills/<name>/… + skill.json in each skill + skills-manifest.json
 *   dist/dashnex-skills-<version>.tgz.sha256  hex digest of the tarball
 *   dist/skills-manifest.json                  the manifest, published under a stable name
 *
 * skill.json ({ name, version, source }) tells the CLI which release a folder came from.
 *
 *   node scripts/build.mjs [--tag vX.Y.Z]   → with --tag, fails unless the tag matches the manifest version
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "skills-manifest.json"), "utf8"));
const { version } = manifest;

const tagIndex = process.argv.indexOf("--tag");
if (tagIndex !== -1) {
  const tag = process.argv[tagIndex + 1] ?? "";
  if (tag.replace(/^v/, "") !== version) {
    console.error(`Tag ${tag} does not match skills-manifest.json version ${version}`);
    process.exit(1);
  }
}

const dist = join(root, "dist");
const stage = join(dist, "stage");
rmSync(dist, { recursive: true, force: true });
mkdirSync(join(stage, "skills"), { recursive: true });

for (const name of manifest.skills) {
  const target = join(stage, "skills", name);
  cpSync(join(root, "skills", name), target, { recursive: true, filter: (src) => !src.endsWith(".DS_Store") });
  writeFileSync(join(target, "skill.json"), `${JSON.stringify({ name, version, source: "dashnex/skills" }, null, 2)}\n`);
}
cpSync(join(root, "skills-manifest.json"), join(stage, "skills-manifest.json"));

const tarball = join(dist, `dashnex-skills-${version}.tgz`);
execFileSync("tar", ["-czf", tarball, "-C", stage, "skills", "skills-manifest.json"], {
  env: { ...process.env, COPYFILE_DISABLE: "1" },
});
rmSync(stage, { recursive: true, force: true });

// Stable-named copy for releases/latest/download/skills-manifest.json (the CLI's version check).
cpSync(join(root, "skills-manifest.json"), join(dist, "skills-manifest.json"));

const sha256 = createHash("sha256").update(readFileSync(tarball)).digest("hex");
writeFileSync(`${tarball}.sha256`, `${sha256}\n`);
console.log(`${tarball}\nsha256 ${sha256}`);
