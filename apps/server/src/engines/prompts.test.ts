import { describe, expect, it } from "vitest";
import { ENGINES, modelArgs, screenPrompt } from "./worker.js";

const CLAUDE_TRUST = ` Accessing workspace:
 /srv/work/demo
 Quick safety check: Is this a project you created or one you trust? (Like your
 own code, a well-known open source project, or work from your team). If not,
 take a moment to review what's in this folder first.
 ❯ No, exit
   Yes, I trust this folder
 Enter to confirm · Esc to cancel`;

const CLAUDE_WORKING = `⏺ Reading the test files
✻ Churned for 6s
❯
  ⏵⏵ accept edits on (shift+tab to cycle)`;

const CODEX_MODEL = `• Hook failed
■ The 'model-x' model is not supported when using Codex with a ChatGPT
account.
› Ask Codex to do anything
  model-x default · /srv/work/demo`;

describe("the model a Worker is started with", () => {
  it("goes to Claude Code and Codex as their own flag", () => {
    expect(modelArgs(ENGINES.claude, "model-a")).toEqual(["--model", "model-a"]);
    expect(modelArgs(ENGINES.codex, "model-a")).toEqual(["--model", "model-a"]);
  });

  it("adds nothing with no model, or for an engine that takes none", () => {
    expect(modelArgs(ENGINES.codex, undefined)).toEqual([]);
    expect(modelArgs(ENGINES.codex, null)).toEqual([]);
    expect(modelArgs(ENGINES.grok, "model-a")).toEqual([]);
  });
});

describe("a screen that waits on a person", () => {
  it("names Claude Code's trust question", () => {
    expect(screenPrompt(ENGINES.claude, CLAUDE_TRUST)).toBe(
      "Claude Code asks whether to trust this folder. Open the terminal and answer it.",
    );
  });

  it("names a permission question", () => {
    expect(screenPrompt(ENGINES.claude, "Bash command\n  rm notes.txt\n Do you want to proceed?\n ❯ 1. Yes")).toBe(
      "Claude Code asks for permission. Open the terminal and answer it.",
    );
    expect(screenPrompt(ENGINES.codex, "Would you like to run the following command?\n  $ rm notes.txt")).toBe(
      "Codex asks for permission. Open the terminal and answer it.",
    );
  });

  it("names a Codex model the account may not use", () => {
    expect(screenPrompt(ENGINES.codex, CODEX_MODEL)).toContain("Codex cannot use its default model with this account.");
  });

  it("says nothing while the CLI works, and for an engine with no screen", () => {
    expect(screenPrompt(ENGINES.claude, CLAUDE_WORKING)).toBeNull();
    expect(screenPrompt(ENGINES.codex, "• Ran npm test\n› Ask Codex to do anything")).toBeNull();
    expect(screenPrompt(ENGINES.grok, CLAUDE_TRUST)).toBeNull();
  });
});
