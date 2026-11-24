import { describe, expect, it } from "vitest";
import { parseArgs } from "./run.js";
import { nextPosition, parseNoteArgs } from "./note.js";

describe("maru note", () => {
  it("parses list, show, create, and write", () => {
    expect(parseArgs(["note", "ls"])).toEqual({ command: "note", note: { action: "ls" } });
    expect(parseArgs(["note", "cat", "note-1"])).toEqual({ command: "note", note: { action: "cat", id: "note-1" } });
    expect(parseNoteArgs(["new", "--kind", "collection", "--parent", "note-1", "--title=Plan", "--body", "-kept"])).toEqual({
      action: "new",
      kind: "collection",
      parent: "note-1",
      title: "Plan",
      body: "-kept",
    });
    expect(parseNoteArgs(["write", "--body=-hidden", "note-1"])).toEqual({
      action: "write",
      id: "note-1",
      body: "-hidden",
    });
    expect(parseNoteArgs(["new"])).toEqual({ action: "new", kind: "page" });
    expect(
      parseNoteArgs(["new", "--props", "{\"a\":1}", "--schema", "{\"status\":{\"type\":\"select\"}}", "--views", "[]"]),
    ).toEqual({
      action: "new",
      kind: "page",
      props: { a: 1 },
      schema: { status: { type: "select" } },
      views: [],
    });
    expect(() => parseNoteArgs(["new", "--props", "nope"])).toThrow(/--props/);
  });

  it("rejects a missing id, a bad kind, and an unknown flag", () => {
    expect(() => parseNoteArgs([])).toThrow(/usage: maru note/);
    expect(() => parseNoteArgs(["ls", "extra"])).toThrow(/no arguments/);
    expect(() => parseNoteArgs(["cat"])).toThrow(/maru note cat/);
    expect(() => parseNoteArgs(["write", "note-1"])).toThrow(/--body/);
    expect(() => parseNoteArgs(["new", "--kind", "folder"])).toThrow(/maru note new/);
    expect(() => parseNoteArgs(["new", "--nope"])).toThrow(/unknown option/);
    expect(() => parseNoteArgs(["write", "note-1", "--body"])).toThrow(/--body/);
  });

  it("places the first sibling at a0 and appends 0 after the last", () => {
    expect(nextPosition([], null)).toBe("a0");
    expect(nextPosition([{ parent: null, position: "a0" }], null)).toBe("a00");
    expect(
      nextPosition(
        [
          { parent: null, position: "a00" },
          { parent: null, position: "a0" },
          { parent: "other", position: "z" },
        ],
        null,
      ),
    ).toBe("a000");
    expect(before("a0", "a00")).toBe(true);
  });
});

function before(left: string, right: string): boolean {
  return left < right;
}
