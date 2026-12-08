import assert from "node:assert/strict";
import { test } from "node:test";
import { labelsToAdd, linkedIssues, titleLabels } from "./pr-labels.mjs";

const EXISTING = [
  "type:bug", "type:feature", "type:docs", "type:chore", "type:task",
  "area:assistant", "area:desktop", "area:docs", "area:infra", "area:web", "area:sync",
  "priority:p0", "priority:p1", "priority:p2",
];

const input = (overrides) => ({ title: "fix(desktop): keep focus", current: [], issueLabels: [], existing: EXISTING, ...overrides });

test("a fork PR that closes a labeled issue gets that issue's labels", () => {
  assert.deepEqual(
    labelsToAdd(input({ issueLabels: [["type:bug", "area:desktop", "area:sync", "priority:p1", "good first issue"]] })),
    ["type:bug", "area:desktop", "area:sync", "priority:p1"],
  );
});

test("a PR with no linked issue gets labels from its title and priority:p2", () => {
  assert.deepEqual(labelsToAdd(input({})), ["type:bug", "area:desktop", "priority:p2"]);
  assert.deepEqual(labelsToAdd(input({ title: "feat(server): add voice" })), ["type:feature", "area:assistant", "priority:p2"]);
  assert.deepEqual(labelsToAdd(input({ title: "docs: fix a typo" })), ["type:docs", "area:docs", "priority:p2"]);
  assert.deepEqual(labelsToAdd(input({ title: "ci(release): pin node" })), ["type:chore", "area:infra", "priority:p2"]);
});

test("the title fills only the kinds the issue lacks", () => {
  assert.deepEqual(labelsToAdd(input({ issueLabels: [["type:feature"]] })), ["type:feature", "area:desktop", "priority:p2"]);
});

test("the first linked issue with a kind wins", () => {
  assert.deepEqual(
    labelsToAdd(input({ issueLabels: [["priority:p0"], ["type:task", "priority:p2"]] })),
    ["type:task", "area:desktop", "priority:p0"],
  );
});

test("a kind someone already set is never added to or replaced", () => {
  assert.deepEqual(labelsToAdd(input({ current: ["type:feature", "area:web"], issueLabels: [["type:bug", "area:desktop"]] })), ["priority:p2"]);
  assert.deepEqual(labelsToAdd(input({ current: ["type:bug", "area:desktop", "priority:p1"] })), []);
});

test("a scope with no matching area label adds no area", () => {
  assert.deepEqual(labelsToAdd(input({ title: "feat(openclaw-bridge): x" })), ["type:feature", "priority:p2"]);
  assert.deepEqual(labelsToAdd(input({ title: "chore: tidy" })), ["type:chore", "priority:p2"]);
  assert.deepEqual(labelsToAdd(input({ issueLabels: [["area:missing"]] })), ["type:bug", "area:desktop", "priority:p2"]);
});

test("a title outside Conventional Commits still gets the default priority", () => {
  assert.deepEqual(titleLabels("Update docs"), { priority: "priority:p2" });
  assert.deepEqual(titleLabels("feature(desktop): x"), { priority: "priority:p2" });
  assert.deepEqual(titleLabels("feat(desktop)!: drop x"), { type: "type:feature", area: "area:desktop", priority: "priority:p2" });
});

test("issue links are read from Closes, Fixes, Resolves and Part of", () => {
  assert.deepEqual(linkedIssues("Closes #12\nfixes #3, Part of #12\nResolves #40\nsee #99"), [12, 3, 40]);
  assert.deepEqual(linkedIssues(""), []);
});
