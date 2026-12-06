import { describe, expect, it } from "vitest";
import { activeText, addItem, parseItems, retireItem, selectFacts } from "./items.js";

const FILE = [
  "# People",
  "- Test Person prefers short replies (as of 2026-10-02)",
  "  and no emoji",
  "[2026-09-01] The office is on the fourth floor",
  "",
  "## Schedule",
  "* The team meets on Tuesdays (as of 2026-08-01) (superseded 2026-10-01)",
  "- ~~Lunch is at noon~~",
  "1. The team meets on Fridays",
  "",
].join("\n");

describe("memory items", () => {
  it("reads lines as items with dates, continuation lines, and superseded marks", () => {
    const items = parseItems(FILE);
    expect(items.map((item) => [item.text, item.date, item.superseded])).toEqual([
      ["Test Person prefers short replies (as of 2026-10-02) and no emoji", null, false],
      ["The office is on the fourth floor", "2026-09-01", false],
      ["The team meets on Tuesdays (as of 2026-08-01) (superseded 2026-10-01)", null, true],
      ["~~Lunch is at noon~~", null, true],
      ["The team meets on Fridays", null, false],
    ]);
    expect(parseItems("- Uses metric units (as of 2026-01-05)")[0]).toMatchObject({ text: "Uses metric units", date: "2026-01-05" });
  });

  it("leaves superseded lines out of the loaded text and keeps the rest byte for byte", () => {
    expect(activeText(FILE)).toBe(FILE.replace(/\* The team meets on Tuesdays[^\n]*\n- ~~Lunch is at noon~~\n/, ""));
    expect(activeText("plain text\n")).toBe("plain text\n");
  });

  it("adds an item once and ignores the same words again", () => {
    const first = addItem("", "The printer is in room 3.", "2026-12-01");
    expect(first).toEqual({ text: "- The printer is in room 3. (as of 2026-12-01)\n", added: true });
    expect(addItem(first.text, "the printer is in ROOM 3", "2026-12-02")).toEqual({ text: first.text, added: false });
    expect(addItem("no newline", "Second", "2026-12-01").text).toBe("no newline\n- Second (as of 2026-12-01)\n");
    expect(addItem("x\n", "  ", "2026-12-01").added).toBe(false);
  });

  it("retires one item into a superseded line and leaves the others", () => {
    const source = "# Money\n- The invoice currency is euros (as of 2026-06-01)\n- Rent is due on the 5th\n";
    const moved = retireItem(source, 0, "2026-12-01", "The invoice currency is Swiss francs.");
    expect(moved).toEqual({
      facts: "# Money\n- Rent is due on the 5th\n",
      line: "- The invoice currency is euros (as of 2026-06-01) (superseded 2026-12-01: The invoice currency is Swiss francs.)",
    });
    expect(retireItem(source, 7, "2026-12-01", "x")).toBeNull();
  });

  it("keeps the newest items in file order when the file is over the cap", () => {
    const source = [
      "- old one (as of 2025-01-01)",
      "- newest dated (as of 2026-11-01)",
      "- middle (as of 2026-03-01)",
      "- undated after middle",
    ].join("\n");
    const picked = selectFacts(source, 60);
    expect(picked.text).toBe("- newest dated (as of 2026-11-01)\n- undated after middle");
    expect(picked.left.map((item) => item.text)).toEqual(["old one", "middle"]);
    expect(selectFacts(source, 10_000)).toEqual({ text: source, left: [] });
    expect(selectFacts("f".repeat(100), 40).text).toBe("f".repeat(40));
  });
});
