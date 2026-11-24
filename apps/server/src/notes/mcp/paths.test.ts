import { describe, expect, it } from "vitest";
import { pathOf, resolveRef, type PathNote } from "./paths.js";

const notes: PathNote[] = [
  { id: "folder", title: "Folder", parent: null, trashedAt: null },
  { id: "child", title: "Child", parent: "folder", trashedAt: null },
  { id: "twin-a", title: "Twin", parent: null, trashedAt: null },
  { id: "twin-b", title: "Twin", parent: null, trashedAt: null },
  { id: "gone", title: "Gone", parent: null, trashedAt: "2026-01-02T03:04:05.000Z" },
];

describe("note paths", () => {
  it("joins ancestor titles and the note title", () => {
    expect(pathOf(notes, "child")).toBe("Folder/Child");
    expect(pathOf(notes, "folder")).toBe("Folder");
  });

  it("prefers an id, then an exact path, and keeps twins ambiguous", () => {
    expect(resolveRef(notes, "child")).toEqual({ status: "one", note: notes[1] });
    expect(resolveRef(notes, "Folder/Child").status).toBe("one");
    expect(resolveRef(notes, "folder/child").status).toBe("one");
    expect(resolveRef(notes, "Twin").status).toBe("many");
    expect(resolveRef(notes, "Gone")).toEqual({ status: "none" });
    expect(resolveRef(notes, "Folder/")).toEqual({ status: "none" });
    expect(resolveRef(notes, "Missing")).toEqual({ status: "none" });
  });
});
