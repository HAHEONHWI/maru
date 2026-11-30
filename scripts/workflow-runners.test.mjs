import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".github", "workflows");
const trustedTriggers = new Set(["push", "workflow_dispatch", "release", "schedule"]);

const workflows = readdirSync(dir)
  .filter((name) => /\.ya?ml$/.test(name))
  .map((name) => {
    const text = readFileSync(path.join(dir, name), "utf8");
    const lines = text.split("\n");
    const start = lines.findIndex((line) => /^(on|"on"|'on'):/.test(line));
    assert.notEqual(start, -1, `${name} has no top-level on:`);
    const inline = lines[start].replace(/^[^:]+:\s*/, "").trim();
    const triggers = [];
    if (inline) {
      triggers.push(...inline.replace(/[[\]]/g, "").split(",").map((t) => t.trim()).filter(Boolean));
    } else {
      for (const line of lines.slice(start + 1)) {
        if (/^\S/.test(line)) break;
        const key = /^ {2}([a-z_]+):/.exec(line);
        if (key) triggers.push(key[1]);
      }
    }
    const selfHosted = lines.some((line) => /^\s*runs-on:.*self-hosted/.test(line));
    return { name, triggers, selfHosted };
  });

test("every workflow file is read", () => {
  assert.ok(workflows.length > 0);
  for (const { name, triggers } of workflows) {
    assert.ok(triggers.length > 0, `${name} has no triggers`);
  }
});

test("self-hosted runners only take trusted events", () => {
  for (const { name, triggers, selfHosted } of workflows) {
    if (!selfHosted) continue;
    const untrusted = triggers.filter((t) => !trustedTriggers.has(t));
    assert.deepEqual(untrusted, [], `${name} runs on a self-hosted runner and is triggered by ${untrusted.join(", ")}`);
  }
});

test("no workflow uses pull_request_target", () => {
  for (const { name, triggers } of workflows) {
    assert.ok(!triggers.includes("pull_request_target"), `${name} uses pull_request_target`);
  }
});

test("pull requests get checks on a GitHub-hosted runner", () => {
  const pr = workflows.filter((w) => w.triggers.includes("pull_request"));
  assert.ok(pr.length > 0, "no workflow runs on pull_request");
  for (const { name, selfHosted } of pr) assert.ok(!selfHosted, `${name} uses a self-hosted runner`);
});
