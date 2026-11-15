#!/usr/bin/env node
/**
 * Fail if git-tracked paths collide when compared case-insensitively.
 * Protects macOS (case-insensitive FS) from duplicate basenames that break bundlers.
 *
 * Usage: node scripts/check-case-collisions.mjs
 */
import { execFileSync } from "node:child_process";

const files = execFileSync("git", ["ls-files", "-z"], { encoding: "buffer" })
  .toString("utf8")
  .split("\0")
  .filter(Boolean);

/** @type {Map<string, string[]>} */
const byLower = new Map();
for (const file of files) {
  const key = file.toLowerCase();
  const list = byLower.get(key);
  if (list) list.push(file);
  else byLower.set(key, [file]);
}

const collisions = [...byLower.values()].filter((group) => group.length > 1);
if (collisions.length === 0) {
  process.exit(0);
}

console.error("Case-only filename collisions detected:");
for (const group of collisions) {
  console.error(`  ${group.sort().join(" ↔ ")}`);
}
console.error(
  "\nRename so paths differ by more than case (macOS case-insensitive FS).",
);
process.exit(1);
