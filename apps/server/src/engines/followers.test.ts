import { describe, expect, it } from "vitest";
import { followClaude } from "./claude-transcript.js";
import { followCodex } from "./codex-transcript.js";
import { transcriptFollower, transcriptPlace, workerEngineName } from "./followers.js";
import { ENGINES, WORKER_ENGINES, engineCapabilities } from "./worker.js";

describe("transcriptFollower", () => {
  it("gives each engine its follower", () => {
    expect(transcriptFollower("claude")).toBe(followClaude);
    expect(transcriptFollower("claude-code")).toBe(followClaude);
    expect(transcriptFollower("codex")).toBe(followCodex);
  });

  it("gives none for grok, an unknown engine and no engine", () => {
    expect(transcriptFollower("grok")).toBeNull();
    expect(transcriptFollower("nope")).toBeNull();
    expect(transcriptFollower("constructor")).toBeNull();
    expect(transcriptFollower(null)).toBeNull();
  });

  it("keeps the terminal capability only for an engine with no readable transcript", () => {
    const bare = { ...ENGINES.claude, transcript: "none" } as const;
    expect(engineCapabilities(bare)).toContain("terminal");
    expect(engineCapabilities(bare)).not.toContain("transcript");
    expect(ENGINES.grok.transcript).toBe("live");
    expect(engineCapabilities(ENGINES.grok)).not.toContain("terminal");
  });

  it("has a follower exactly where the description says the transcript is readable", () => {
    for (const name of WORKER_ENGINES) {
      const readable = ENGINES[name].transcript !== "none";
      expect(transcriptFollower(name) !== null).toBe(ENGINES[name].transcript === "jsonl");
      expect(engineCapabilities(ENGINES[name]).includes("transcript")).toBe(readable);
    }
  });
});

describe("workerEngineName", () => {
  it("names the engine of a Worker", () => {
    expect(workerEngineName("claude-code")).toBe("claude");
    expect(workerEngineName("codex")).toBe("codex");
    expect(workerEngineName("cursor")).toBe("grok");
    expect(workerEngineName("toString")).toBeNull();
    expect(workerEngineName(null)).toBeNull();
  });
});

describe("transcriptPlace", () => {
  it("finds the folder each engine writes under", () => {
    expect(transcriptPlace("claude", { HOME: "/home/example" })).toEqual({ root: "/home/example/.claude/projects", depth: 1 });
    expect(transcriptPlace("claude", { HOME: "/home/example", CLAUDE_CONFIG_DIR: "/config" })).toEqual({ root: "/config/projects", depth: 1 });
    expect(transcriptPlace("codex", { HOME: "/home/example" })).toEqual({ root: "/home/example/.codex/sessions", depth: 3 });
    expect(transcriptPlace("codex", { CODEX_HOME: "/codex" })).toEqual({ root: "/codex/sessions", depth: 3 });
  });

  it("has no folder for grok or without a home", () => {
    expect(transcriptPlace("grok", { HOME: "/home/example" })).toBeNull();
    expect(transcriptPlace("claude", {})).toBeNull();
  });
});
