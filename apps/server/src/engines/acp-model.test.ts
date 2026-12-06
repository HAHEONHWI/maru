import { describe, expect, it } from "vitest";
import { acpEffortLevel, acpSessionModel } from "./acp-model.js";

const OFFERED = [
  "gemini-4-neon-high",
  "gemini-4-neon-low",
  "gemini-pro-orchestrator",
  "claude-opus-5-5-low",
  "claude-opus-5-5-medium",
  "claude-opus-5-5-high",
];

describe("ACP session model ids", () => {
  it("keeps an id the agent offers", () => {
    expect(acpSessionModel(OFFERED, "claude-opus-5-5-low", "high")).toBe("claude-opus-5-5-low");
    expect(acpSessionModel(OFFERED, "gemini-pro-orchestrator", null)).toBe("gemini-pro-orchestrator");
  });

  it("adds the effort to a base id, and the nearest offered level when that effort is missing", () => {
    expect(acpSessionModel(OFFERED, "claude-opus-5-5", "high")).toBe("claude-opus-5-5-high");
    expect(acpSessionModel(OFFERED, "claude-opus-5-5", "medium")).toBe("claude-opus-5-5-medium");
    expect(acpSessionModel(OFFERED, "claude-opus-5-5", "max")).toBe("claude-opus-5-5-high");
    expect(acpSessionModel(OFFERED, "claude-opus-5-5", "min")).toBe("claude-opus-5-5-low");
  });

  it("uses high with no effort or an effort off the ladder", () => {
    expect(acpSessionModel(OFFERED, "claude-opus-5-5", null)).toBe("claude-opus-5-5-high");
    expect(acpSessionModel(OFFERED, "claude-opus-5-5", "turbo")).toBe("claude-opus-5-5-high");
  });

  it("matches only effort suffixes", () => {
    expect(acpSessionModel(OFFERED, "gemini-4", "high")).toBeNull();
    expect(acpSessionModel(OFFERED, "claude-sonnet-5-5", "high")).toBeNull();
  });

  it("picks the thinking level closest to the effort", () => {
    const levels = ["low", "medium", "high", "xhigh"];
    expect(acpEffortLevel(levels, "max")).toBe("xhigh");
    expect(acpEffortLevel(levels, "medium")).toBe("medium");
    expect(acpEffortLevel(levels, null)).toBe("high");
    expect(acpEffortLevel([], "high")).toBeNull();
  });
});
