import { describe, expect, it } from "vitest";
import { composeSystem, instructionsSection, skillsSection, withSummary } from "./context.js";

describe("composeSystem", () => {
  it("puts each section in order and leaves an empty one out", () => {
    const system = composeSystem({
      instructions: "Be brief.",
      profile: "Lives in one city.",
      facts: "The sky is green.",
      brief: "",
      decisions: "",
      skills: [{ name: "maru", description: "Commands a bot can run." }],
    });
    expect(system.indexOf("# Instructions")).toBeLessThan(system.indexOf("# Profile"));
    expect(system.indexOf("# Profile")).toBeLessThan(system.indexOf("# Facts"));
    expect(system.indexOf("# Facts")).toBeLessThan(system.indexOf("# Maru"));
    expect(system.indexOf("# Maru")).toBeLessThan(system.indexOf("# Skills"));
    expect(system).toContain("The sky is green.");
    expect(system).toContain("- `maru`: Commands a bot can run.");
    expect(system).toContain("skill:<name>");
    expect(system).not.toContain("# Brief");
    expect(system).not.toContain("BODY-SENTINEL");
  });

  it("reports a cut in the request and lists skills after the note", () => {
    const system = composeSystem({
      instructions: "",
      profile: "",
      facts: "f".repeat(30_000),
      brief: "",
      decisions: "",
      skills: [{ name: "maru", description: "Commands a bot can run." }],
    });
    expect(system).toContain("[cut] facts: kept 12000 of 30000 characters");
    expect(system.indexOf("[cut]")).toBeLessThan(system.indexOf("# Skills"));
    expect(system).not.toContain("f".repeat(12_001));
  });

  it("keeps a section function to one heading", () => {
    expect(instructionsSection("Be brief.").text).toBe("# Instructions\nBe brief.");
    expect(instructionsSection("").text).toBe("");
    expect(skillsSection([]).text).toBe("");
  });
});

describe("withSummary", () => {
  it("leaves an empty summary out and places the earlier conversation first", () => {
    expect(withSummary("Be brief.", "")).toBe("Be brief.");
    expect(withSummary("", "The harbour is closed.")).toBe("# Earlier conversation\nThe harbour is closed.");
    expect(withSummary("Be brief.", "The harbour is closed.")).toBe(
      "# Earlier conversation\nThe harbour is closed.\n\nBe brief.",
    );
  });
});
