#!/usr/bin/env node
import { execFileSync } from "node:child_process";

const files = execFileSync("git", ["ls-files", "-z"], { encoding: "buffer" })
  .toString("utf8")
  .split("\0")
  .filter(Boolean);

const MODULE_EXT = /\.(?:[cm]?[jt]sx?)$/;

/**
 * @param {(file: string) => string | null} keyOf
 * @returns {string[][]}
 */
function groupsBy(keyOf) {
  /** @type {Map<string, string[]>} */
  const byKey = new Map();
  for (const file of files) {
    const key = keyOf(file);
    if (key === null) continue;
    const list = byKey.get(key);
    if (list) list.push(file);
    else byKey.set(key, [file]);
  }
  return [...byKey.values()].filter((group) => group.length > 1);
}

const pathCollisions = groupsBy((file) => file.toLowerCase());

const moduleCollisions = groupsBy((file) =>
  MODULE_EXT.test(file) ? file.replace(MODULE_EXT, "").toLowerCase() : null,
).filter((group) => {
  const stems = new Set(group.map((file) => file.replace(MODULE_EXT, "")));
  return stems.size > 1;
});

if (pathCollisions.length === 0 && moduleCollisions.length === 0) {
  process.exit(0);
}

if (pathCollisions.length > 0) {
  console.error("Case-only filename collisions detected:");
  for (const group of pathCollisions) {
    console.error(`  ${group.sort().join(" ↔ ")}`);
  }
}
if (moduleCollisions.length > 0) {
  console.error(
    "Case-only module specifier collisions detected (same import path on macOS):",
  );
  for (const group of moduleCollisions) {
    console.error(`  ${group.sort().join(" ↔ ")}`);
  }
}
console.error(
  "\nRename so paths differ by more than case (macOS case-insensitive FS).",
);
process.exit(1);
