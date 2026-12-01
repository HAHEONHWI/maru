#!/usr/bin/env node
import { fileURLToPath } from "node:url";

const STABLE = /^(\d+)\.(\d+)\.(\d+)$/;

function parts(version) {
  const match = STABLE.exec(version);
  if (!match) return null;
  return match.slice(1).map(Number);
}

export function assertReleaseVersion(requested, latestTag) {
  const next = parts(requested);
  if (!next) throw new Error(`version must be X.Y.Z, got "${requested}"`);
  const latest = parts(String(latestTag).replace(/^v/, ""));
  if (!latest) throw new Error(`latest stable release is not X.Y.Z: "${latestTag}"`);
  for (let i = 0; i < 3; i++) {
    if (next[i] > latest[i]) return requested;
    if (next[i] < latest[i]) break;
  }
  throw new Error(`version ${requested} is not newer than the latest stable release ${latestTag}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const read = (flag) => {
    const at = args.indexOf(flag);
    return at === -1 ? undefined : args[at + 1];
  };
  try {
    console.log(assertReleaseVersion(read("--version") ?? "", read("--latest") ?? ""));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
