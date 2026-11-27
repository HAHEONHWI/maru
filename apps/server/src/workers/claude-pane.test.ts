import { describe, expect, it } from "vitest";
import { paneReply, squashReply } from "./claude-pane.js";

const BOX = [
  "────────────────────────────────────────────────────────────",
  "❯ ",
  "────────────────────────────────────────────────────────────",
  "  ⏵⏵ auto mode on (shift+tab to cycle) · esc to interrupt",
];

function pane(...lines: readonly string[]): string {
  return [...lines, ...BOX].join("\n");
}

describe("paneReply", () => {
  it("reads the reply block above the spinner and joins its wrapped lines", () => {
    const shown = pane(
      " ▐▛███▜▌   Claude Code v2.1.332",
      "",
      "❯ Write a few lines about rivers.",
      "",
      "● Rivers always run toward lower ground. Snow melt and springs gather into   ",
      "  small streams, and the streams meet and grow wider.",
      "",
      "  People settled beside them first.",
      "",
      "✽ Wrangling… (5s · ↓ 273 tokens)",
      "                                                    ◐ medium · /effort",
    );
    expect(paneReply(shown)).toEqual({
      head: "Rivers always run toward lower ground. S",
      text: "Rivers always run toward lower ground. Snow melt and springs gather into small streams, and the streams meet and grow wider.\n\nPeople settled beside them first.",
    });
  });

  it("grows by appending when the next wrapped line arrives", () => {
    const first = paneReply(pane("● One two three four", "* Working… (1s)"));
    const next = paneReply(pane("● One two three four", "  five six", "* Working… (2s)"));
    expect(first?.text).toBe("One two three four");
    expect(next?.text.startsWith(first?.text ?? "?")).toBe(true);
    expect(next?.head).toBe(first?.head);
  });

  it("keeps the breaks of list and code lines", () => {
    const shown = pane("● Steps:", "  - read the file", "  - write the summary", "      const x = 1", "✻ Working… (3s)");
    expect(paneReply(shown)?.text).toBe("Steps:\n- read the file\n- write the summary\nconst x = 1");
  });

  it("is null for a tool call, an idle screen, and a prompt line between", () => {
    expect(paneReply(pane("● Bash(ls -la)", "  ⎿  Running…", "✻ Working… (3s)"))).toBeNull();
    expect(paneReply(pane("● Read(src/index.ts)", "✻ Working… (3s)"))).toBeNull();
    expect(paneReply(pane("● Running 1 shell command…", "✻ Working… (3s)"))).toBeNull();
    expect(paneReply(pane("● All done.", "", "✻ Brewed for 11s"))).toBeNull();
    expect(paneReply(pane("● Earlier answer.", "", "❯ a steer from the user", "", "✻ Working… (3s)"))).toBeNull();
    expect(paneReply("")).toBeNull();
  });
});

describe("squashReply", () => {
  it("ignores wrapping and Markdown marks the pane does not draw", () => {
    expect(squashReply("**Bold** and `code`\n- item")).toBe(squashReply("Bold and code item"));
  });
});
