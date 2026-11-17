#!/usr/bin/env node
/**
 * CI / local test entry for the root Vitest workspace.
 *
 * Modes (MARU_TEST_MODE):
 * - changed  — vitest --changed against MARU_TEST_CHANGED (merge base / sha)
 * - shard    — vitest --shard=MARU_TEST_SHARD (e.g. 1/3) with blob reporter when MARU_TEST_BLOB=1
 * - full     — entire suite (default)
 *
 * Always runs skill node:test scripts after Vitest unless MARU_TEST_SKIP_SKILLS=1.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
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
} else if (mode === "shard") {
  const shard = process.env.MARU_TEST_SHARD;
  if (!shard) {
    console.error("MARU_TEST_SHARD is required when MARU_TEST_MODE=shard (e.g. 1/3)");
    process.exit(2);
  }
  args.push(`--shard=${shard}`);
  if (process.env.MARU_TEST_BLOB === "1") {
    const reports = path.join(root, ".vitest-reports");
    mkdirSync(reports, { recursive: true });
    const index = shard.split("/")[0] ?? "0";
    args.push("--reporter=default", "--reporter=blob", `--outputFile.blob=${path.join(reports, `blob-${index}.json`)}`);
  }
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
