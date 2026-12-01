import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { sweep } from "./sweep-test-processes.mjs";

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test("kills a process left under the run folder and removes the folder", { skip: process.platform !== "linux" }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sweep-test-"));
  const child = spawn("sleep", ["60"], { detached: true, stdio: "ignore", env: { ...process.env, TMUX_TMPDIR: dir } });
  child.unref();
  const pid = child.pid;
  assert.ok(pid);
  const leaked = await sweep(dir);
  assert.deepEqual(leaked.map((entry) => entry.pid), [pid]);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(alive(pid), false);
  assert.equal(existsSync(dir), false);
});

test("reports nothing when no process belongs to the folder", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sweep-test-"));
  assert.deepEqual(await sweep(dir), []);
  assert.equal(existsSync(dir), false);
});
