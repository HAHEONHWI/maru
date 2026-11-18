import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  bundleSizes,
  median,
  parseArgs,
  percentile,
} from "./bench-desktop.mjs";

test("parseArgs reads the options and keeps the defaults", () => {
  assert.deepEqual(parseArgs([]), {
    runs: 5,
    messages: 600,
    json: null,
    skipBuild: false,
    startupOnly: false,
  });
  assert.deepEqual(
    parseArgs([
      "--runs",
      "3",
      "--messages",
      "50",
      "--json",
      "out.json",
      "--skip-build",
    ]),
    {
      runs: 3,
      messages: 50,
      json: "out.json",
      skipBuild: true,
      startupOnly: false,
    },
  );
});

test("parseArgs rejects bad input", () => {
  assert.throws(() => parseArgs(["--runs", "0"]), /positive whole number/);
  assert.throws(() => parseArgs(["--runs"]), /positive whole number/);
  assert.throws(() => parseArgs(["--fast"]), /unknown option/);
});

test("median and percentile", () => {
  assert.equal(median([5, 1, 3]), 3);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.ok(Number.isNaN(median([])));
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.95), 10);
  assert.equal(percentile([10, 20], 0.5), 20);
});

test("bundleSizes counts what index.html loads and every chunk", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "maru-bench-test-"));
  try {
    mkdirSync(path.join(dir, "assets"));
    writeFileSync(
      path.join(dir, "index.html"),
      '<script type="module" src="./assets/index-a.js"></script><link rel="stylesheet" href="./assets/index-b.css">',
    );
    writeFileSync(path.join(dir, "assets", "index-a.js"), "x".repeat(2048));
    writeFileSync(path.join(dir, "assets", "index-b.css"), "y".repeat(1024));
    writeFileSync(path.join(dir, "assets", "lazy-c.js"), "z".repeat(1024));
    assert.deepEqual(bundleSizes(dir), {
      startupJsKb: 2,
      startupCssKb: 1,
      totalJsKb: 3,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
