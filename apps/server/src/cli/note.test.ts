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
    expect(parseNoteArgs(["search", "--limit", "5", "--within", "note-1", "hello", "world"])).toEqual({
      action: "search",
      query: "hello world",
      limit: 5,
      within: "note-1",
    });
    expect(parseNoteArgs(["backlinks", "note-1"])).toEqual({ action: "backlinks", id: "note-1" });
  });

  it("rejects a missing id, a bad kind, and an unknown flag", () => {
    expect(() => parseNoteArgs([])).toThrow(/usage: maru note/);
    expect(() => parseNoteArgs(["ls", "extra"])).toThrow(/no arguments/);
    expect(() => parseNoteArgs(["cat"])).toThrow(/maru note cat/);
    expect(() => parseNoteArgs(["write", "note-1"])).toThrow(/--body/);
    expect(() => parseNoteArgs(["new", "--kind", "folder"])).toThrow(/maru note new/);
    expect(() => parseNoteArgs(["new", "--nope"])).toThrow(/unknown option/);
    expect(() => parseNoteArgs(["write", "note-1", "--body"])).toThrow(/--body/);
    expect(() => parseNoteArgs(["search"])).toThrow(/maru note search/);
    expect(() => parseNoteArgs(["search", "--limit", "0", "hello"])).toThrow(/maru note search/);
    expect(() => parseNoteArgs(["search", "--nope", "hello"])).toThrow(/unknown option/);
    expect(() => parseNoteArgs(["backlinks"])).toThrow(/maru note backlinks/);
  });

  it("parses move, trash, restore, revisions, and revert", () => {
    expect(parseArgs(["note", "revert", "note-1", "rev-1"])).toEqual({
      command: "note",
      note: { action: "revert", id: "note-1", revision: "rev-1" },
    });
    expect(parseNoteArgs(["mv", "note-1", "--parent=note-2", "--position=a0"])).toEqual({
      action: "mv",
      id: "note-1",
      parent: "note-2",
      position: "a0",
    });
    expect(parseNoteArgs(["mv", "--root", "note-1"])).toEqual({ action: "mv", id: "note-1", parent: null });
    expect(parseNoteArgs(["mv", "note-1", "--position", "a00"])).toEqual({ action: "mv", id: "note-1", position: "a00" });
    expect(parseNoteArgs(["rm", "note-1"])).toEqual({ action: "rm", id: "note-1" });
    expect(parseNoteArgs(["restore", "note-1"])).toEqual({ action: "restore", id: "note-1" });
    expect(parseNoteArgs(["revisions", "note-1"])).toEqual({ action: "revisions", id: "note-1" });
    expect(() => parseNoteArgs(["mv", "note-1"])).toThrow(/maru note mv/);
    expect(() => parseNoteArgs(["mv", "note-1", "--parent", "note-2", "--root"])).toThrow(/maru note mv/);
    expect(() => parseNoteArgs(["mv", "note-1", "--position", "a0", "--position", "a00"])).toThrow(/twice/);
    expect(() => parseNoteArgs(["mv", "note-1", "--nope"])).toThrow(/unknown option/);
    expect(() => parseNoteArgs(["rm"])).toThrow(/maru note rm/);
    expect(() => parseNoteArgs(["restore", "note-1", "extra"])).toThrow(/maru note restore/);
    expect(() => parseNoteArgs(["revisions"])).toThrow(/maru note revisions/);
    expect(() => parseNoteArgs(["revert", "note-1"])).toThrow(/maru note revert/);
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
