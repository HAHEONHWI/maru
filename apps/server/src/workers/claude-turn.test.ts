import { describe, expect, it } from "vitest";
import { claudeWatch, readClaudeScreen, type ClaudeDecision, type ClaudeWatch } from "./claude-turn.js";

function decide(overrides: Partial<ClaudeWatch>): ClaudeDecision {
  return claudeWatch({
    status: "running",
    run: "running",
    resultEnded: false,
    transcriptEnded: false,
    screen: "unknown",
    followUp: false,
    resumed: false,
    ...overrides,
  });
}

describe("readClaudeScreen", () => {
  it("treats a spinner as working even when the input box is empty", () => {
    const screen = "│ ❯                                      │\n✻ Thinking…\nesc to interrupt";
    expect(readClaudeScreen(screen)).toBe("working");
  });

  it("treats an empty input box as idle", () => {
    expect(readClaudeScreen("╭────────────────╮\n│ ❯              │\n╰────────────────╯\n")).toBe("idle");
    expect(readClaudeScreen("> \n")).toBe("idle");
  });

  it("does not treat a trust question or a ready line as idle", () => {
    expect(readClaudeScreen("❯ No, exit\n  Yes, I trust this folder\n")).toBe("unknown");
    expect(readClaudeScreen("ready\n")).toBe("unknown");
    expect(readClaudeScreen("API Error: The response stopped arriving\n")).toBe("unknown");
  });
});

describe("claudeWatch", () => {
  it("keeps a spinning worker running after an end_turn and with no result files", () => {
    expect(decide({ screen: "working", transcriptEnded: true })).toMatchObject({
      run: "running",
      turnEnded: false,
      reopen: false,
      signal: null,
    });
  });

  it("treats a spinner as proof the window is alive when the run looked interrupted", () => {
    expect(decide({ status: "running", run: "interrupted", screen: "working" })).toMatchObject({
      run: "running",
      turnEnded: false,
      reopen: false,
    });
    expect(decide({ status: "done", run: "interrupted", screen: "working", transcriptEnded: true })).toMatchObject({
      run: "running",
      turnEnded: false,
      reopen: true,
      signal: null,
    });
  });

  it("ends an idle prompt only together with end_turn", () => {
    expect(decide({ screen: "idle", transcriptEnded: true })).toEqual({
      run: "running",
      turnEnded: true,
      reopen: false,
      signal: "transcript",
      detail: "end_turn",
      resumed: false,
    });
    expect(decide({ screen: "idle" })).toMatchObject({ turnEnded: false, signal: null });
  });

  it("ends on result files even while a spinner is up", () => {
    expect(decide({ screen: "working", resultEnded: true, transcriptEnded: true })).toMatchObject({
      run: "running",
      turnEnded: true,
      reopen: false,
      signal: "run-fact",
      detail: "result",
    });
  });

  it("does not end on end_turn when the screen is not the idle prompt", () => {
    expect(decide({ screen: "unknown", transcriptEnded: true })).toMatchObject({ turnEnded: false, signal: null, run: "running" });
  });

  it("keeps a confirmed dead window as a run-fact end", () => {
    expect(decide({ run: "interrupted", screen: "unknown" })).toMatchObject({
      run: "interrupted",
      turnEnded: false,
      signal: "run-fact",
      detail: "interrupted",
    });
    expect(decide({ run: "gone", screen: "unknown" })).toMatchObject({ run: "gone", signal: "run-fact", detail: "gone" });
  });

  it("does not let a stale end_turn finish a follow-up that has not left it", () => {
    expect(decide({ screen: "idle", transcriptEnded: true, followUp: true, resumed: false })).toMatchObject({
      turnEnded: false,
      signal: null,
      resumed: false,
    });
    expect(decide({ screen: "idle", transcriptEnded: true, followUp: true, resumed: true })).toMatchObject({
      turnEnded: true,
      signal: "transcript",
      resumed: true,
    });
  });

  it("remembers that a follow-up left its old end once the screen works or the transcript moves", () => {
    expect(decide({ followUp: true, screen: "working", transcriptEnded: true }).resumed).toBe(true);
    expect(decide({ followUp: true, transcriptEnded: false, screen: "idle" }).resumed).toBe(true);
    expect(decide({ followUp: false, screen: "working", transcriptEnded: true }).resumed).toBe(false);
  });

  it("lets a real process exit finish even while the screen still spins", () => {
    expect(decide({ run: "succeeded", screen: "working", transcriptEnded: true })).toMatchObject({
      run: "succeeded",
      turnEnded: false,
      reopen: false,
      signal: "run-fact",
      detail: "succeeded",
    });
  });
});
