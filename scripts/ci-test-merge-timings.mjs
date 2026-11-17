#!/usr/bin/env node
/**
 * Merge Vitest blob reports from timed shards and refresh .vitest-timings.json
 * (TimingsReporter runs on --merge-reports).
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const reports = path.join(root, ".vitest-reports");
const vitest = path.join(root, "node_modules", "vitest", "vitest.mjs");

if (!existsSync(reports) || readdirSync(reports).length === 0) {
  console.error(`No blob reports in ${reports}`);
  process.exit(1);
}

const result = spawnSync(process.execPath, [vitest, "run", `--merge-reports=${reports}`], {
  cwd: root,
  stdio: "inherit",
  env: process.env,
});
process.exit(result.status ?? 1);
