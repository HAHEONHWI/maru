import { describe, expect, it } from "vitest";
import { closestEffort, familyRank, pickRoles, strengthOf } from "./rank.js";

describe("task model rank", () => {
  it("puts a mini model below its parent family", () => {
    expect(familyRank("o3-mini")).toBeLessThan(familyRank("o3"));
    expect(familyRank("o1-mini")).toBeLessThan(familyRank("o1"));
    expect(familyRank("o4-mini")).toBeLessThan(familyRank("o4"));
    expect(familyRank("gpt-4o-mini")).toBeLessThan(familyRank("gpt-4o"));
    expect(strengthOf("gpt-4o-mini")).toBeLessThan(strengthOf("claude-haiku-4-5"));
    expect(strengthOf("claude-haiku-4-5")).toBeLessThan(strengthOf("claude-sonnet-4-6"));
    expect(strengthOf("claude-sonnet-4-6")).toBeLessThan(strengthOf("claude-opus-4-6"));
    expect(strengthOf("claude-opus-4-6")).toBeGreaterThan(strengthOf("claude-opus-4-5"));
  });

  it("picks the strongest model when a family is the only one", () => {
    const roles = pickRoles([
      { id: "claude-opus-4-5", images: true },
      { id: "claude-opus-4-6", images: true },
    ]);
    expect(roles).toEqual({
      deep: "claude-opus-4-6",
      standard: "claude-opus-4-6",
      fast: "claude-opus-4-6",
      visual: "claude-opus-4-6",
    });
  });

  it("uses the middle family for standard and skips a model that cannot see images", () => {
    const roles = pickRoles([
      { id: "claude-opus-4-6", images: true },
      { id: "claude-sonnet-4-6", images: true },
      { id: "claude-haiku-4-5", images: true },
      { id: "o3-mini", images: false },
    ]);
    expect(roles.deep).toBe("claude-opus-4-6");
    expect(roles.standard).toBe("claude-sonnet-4-6");
    expect(roles.fast).toBe("o3-mini");
    expect(roles.visual).toBe("claude-opus-4-6");
  });

  it("uses the stronger of two families as standard", () => {
    const roles = pickRoles([
      { id: "claude-opus-4-6", images: true },
      { id: "claude-haiku-4-5", images: true },
    ]);
    expect(roles.standard).toBe("claude-opus-4-6");
    expect(roles.fast).toBe("claude-haiku-4-5");
  });

  it("picks medium, then the closest effort, then the middle of an unknown list", () => {
    expect(closestEffort(["low", "medium", "high"])).toBe("medium");
    expect(closestEffort(["low", "high"])).toBe("low");
    expect(closestEffort(["xhigh"])).toBe("xhigh");
    expect(closestEffort(["thinking"])).toBe("thinking");
    expect(closestEffort([])).toBeNull();
  });
});
