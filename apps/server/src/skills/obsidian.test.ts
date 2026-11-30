import { afterEach, describe, expect, it } from "vitest";
import { forgetObsidianCheck, skillShown, type ObsidianProbe } from "./obsidian.js";

afterEach(() => {
  forgetObsidianCheck();
});

function probe(platform: NodeJS.Platform, running: boolean): ObsidianProbe {
  return { platform, env: {}, now: () => 0, running: () => running };
}

describe("obsidian-cli skill", () => {
  it("shows only on a Mac where the Obsidian app is running", () => {
    expect(skillShown("obsidian-cli", probe("darwin", true))).toBe(true);
    forgetObsidianCheck();
    expect(skillShown("obsidian-cli", probe("darwin", false))).toBe(false);
    forgetObsidianCheck();
    expect(skillShown("obsidian-cli", probe("linux", true))).toBe(false);
    expect(skillShown("obsidian-markdown", probe("linux", false))).toBe(true);
  });

  it("stays hidden under the test guard", () => {
    expect(skillShown("obsidian-cli", { ...probe("darwin", true), env: { MARU_VAULT_GUARD: "1" } })).toBe(false);
  });
});
