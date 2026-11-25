import { describe, expect, it } from "vitest";
import { buildBrief, handoffCue } from "./handoff-fields.js";

describe("handoff brief", () => {
  it("builds what to do, recent lines, links, and decisions", () => {
    const brief = buildBrief("@scout check https://example.com/a", [
      { role: "user", text: "Decision: ship Friday" },
      { role: "assistant", text: "we decided to wait" },
    ]);
    expect(brief).toContain("What to do:\n@scout check https://example.com/a");
    expect(brief).toContain("user: Decision: ship Friday");
    expect(brief).toContain("assistant: we decided to wait");
    expect(brief).toContain("https://example.com/a");
    expect(brief).toContain("Decision: ship Friday");
    expect(brief).toContain("we decided to wait");
  });

  it("says none when the chat has no earlier line, link, or decision", () => {
    const brief = buildBrief("look at the dock", []);
    expect(brief).toContain("Context:\nnone");
    expect(brief).toContain("Links:\nnone");
    expect(brief).toContain("Decisions:\nnone");
    expect(brief).not.toContain("look at the dock\nlook at the dock");
  });

  it("clips a long context line", () => {
    const brief = buildBrief("go", [{ role: "user", text: "x".repeat(800) }]);
    const line = brief.split("\n").find((item) => item.startsWith("user: "));
    expect(line?.length).toBeLessThanOrEqual(500 + "user: ".length);
  });

  it("names each mentioned bot in the turn cue", () => {
    const cue = handoffCue([
      { id: "scout", name: "Scout" },
      { id: "ada", name: "Ada" },
    ]);
    expect(cue).toContain("A brief was already sent");
    expect(cue).toContain("Mentioned: Scout (scout), Ada (ada).");
    expect(cue).toContain("is ordinary text");
  });
});
