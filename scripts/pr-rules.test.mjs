import assert from "node:assert/strict";
import { test } from "node:test";
import { imageOnlyProblems, pullRequestProblems } from "./pr-rules.mjs";

const GOOD = {
  title: "fix(desktop): keep the composer focused after a send",
  body: "## Why\n\nCloses #12",
  labels: ["type:bug", "area:desktop", "priority:p1"],
  bot: false,
};

test("a pull request with a conventional title, an issue link and three labels passes", () => {
  assert.deepEqual(pullRequestProblems(GOOD), []);
  assert.deepEqual(pullRequestProblems({ ...GOOD, body: "Part of #1389" }), []);
});

test("each missing label kind is reported", () => {
  assert.deepEqual(pullRequestProblems({ ...GOOD, labels: ["type:bug"] }), [
    "no area:* label on the PR",
    "no priority:* label on the PR",
  ]);
});

test("a body without an issue link fails", () => {
  assert.deepEqual(pullRequestProblems({ ...GOOD, body: "## Why\n\nIt was broken." }), [
    "body links no issue: add `Closes #N` (or `Part of #N`)",
  ]);
});

test("a title outside Conventional Commits fails", () => {
  assert.equal(pullRequestProblems({ ...GOOD, title: "Update docs" }).length, 1);
  assert.equal(pullRequestProblems({ ...GOOD, title: "feature(desktop): x" }).length, 1);
  assert.deepEqual(pullRequestProblems({ ...GOOD, title: "feat(server)!: drop the old login" }), []);
});

test("a Korean title or body fails", () => {
  assert.deepEqual(pullRequestProblems({ ...GOOD, body: "Closes #12\n\n수정" }), ["title and body must be English"]);
});

test("bots and release preparation are exempt", () => {
  assert.deepEqual(pullRequestProblems({ ...GOOD, bot: true, labels: [], body: "" }), []);
  assert.deepEqual(pullRequestProblems({ ...GOOD, title: "chore: release 0.2.5", labels: [], body: "" }), []);
});

test("a branch that changes only images fails", () => {
  assert.equal(imageOnlyProblems(["docs/shots/a.png", "assets/b.JPG"]).length, 1);
  assert.deepEqual(imageOnlyProblems(["docs/shots/a.png", "docs/shots/README.md"]), []);
  assert.deepEqual(imageOnlyProblems([]), []);
});
