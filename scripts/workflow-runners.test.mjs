import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".github", "workflows");

const workflows = readdirSync(dir)
  .filter((name) => /\.ya?ml$/.test(name))
  .map((name) => {
    const lines = readFileSync(path.join(dir, name), "utf8").split("\n");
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
    const selfHosted = lines.some((line) => !/^\s*#/.test(line) && /self-hosted/.test(line));
    return { name, triggers, selfHosted };
  });

test("every workflow file is read", () => {
  assert.ok(workflows.length > 0);
  for (const { name, triggers } of workflows) {
    assert.ok(triggers.length > 0, `${name} has no triggers`);
  }
});

test("no workflow runs on a self-hosted runner", () => {
  assert.deepEqual(
    workflows.filter((w) => w.selfHosted).map((w) => w.name),
    [],
  );
});

test("only PR rules uses pull_request_target, and it never runs pull request code", () => {
  assert.deepEqual(
    workflows.filter((w) => w.triggers.includes("pull_request_target")).map((w) => w.name),
    ["pr-rules.yml"],
  );
  const text = readFileSync(path.join(dir, "pr-rules.yml"), "utf8");
  assert.match(text, /^permissions: \{\}$/m);
  assert.doesNotMatch(text, /^\s+ref:/m, "checkout must use the base branch");
  assert.doesNotMatch(text, /pull_request\.head|head_ref|head\.sha/, "no pull request head refs");
  assert.doesNotMatch(text, /actions: write|contents: write/);
});

test("the Actions policy allows exactly the events of PR rules", () => {
  const policy = JSON.parse(readFileSync(path.join(dir, "..", "actions-policy.json"), "utf8"));
  assert.deepEqual(policy.conditions.workflow_path, { include: [".github/workflows/pr-rules.yml"], exclude: [] });
  const events = policy.rules.find((rule) => rule.type === "restrict_action_events").parameters.allowed_events;
  const prRules = workflows.find((w) => w.name === "pr-rules.yml");
  assert.deepEqual([...events].sort(), [...prRules.triggers].sort());
});

test("pull requests get checks", () => {
  assert.ok(workflows.some((w) => w.triggers.includes("pull_request")), "no workflow runs on pull requests");
});
