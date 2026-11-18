#!/usr/bin/env node
/**
 * CI / local test entry for the root Vitest workspace.
 *
 * Modes (MARU_TEST_MODE):
 * - changed  — vitest --changed against MARU_TEST_CHANGED (merge base / sha)
 * - full     — entire suite (default)
 *
 * Skills run unless MARU_TEST_SKIP_SKILLS=1. Root script tests always run.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mode = process.env.MARU_TEST_MODE ?? "full";
const vitest = path.join(root, "node_modules", "vitest", "vitest.mjs");

/** @type {string[]} */
const args = ["run"];

if (mode === "changed") {
  const since = process.env.MARU_TEST_CHANGED;
  if (!since) {
    console.error("MARU_TEST_CHANGED is required when MARU_TEST_MODE=changed");
    process.exit(2);
  }
  // Diff-only PRs (docs/CI) may touch no test graph; do not fail the job.
  args.push("--changed", since, "--passWithNoTests");
} else if (mode !== "full") {
  console.error(`Unknown MARU_TEST_MODE=${mode}`);
  process.exit(2);
}

const vitestResult = spawnSync(process.execPath, [vitest, ...args], {
  cwd: root,
  stdio: "inherit",
  env: process.env,
});
if (vitestResult.status) process.exit(vitestResult.status ?? 1);

if (process.env.MARU_TEST_SKIP_SKILLS !== "1") {
  const skills = spawnSync("npm", ["run", "test:skills"], {
    cwd: root,
    stdio: "inherit",
    env: process.env,
  });
  if (skills.status) process.exit(skills.status ?? 1);
}

const scripts = spawnSync("npm", ["run", "test:scripts"], {
  cwd: root,
  stdio: "inherit",
  env: process.env,
});
if (scripts.status) process.exit(scripts.status ?? 1);
