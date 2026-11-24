import { describe, expect, it } from "vitest";
import { pathOf, resolveRef, type PathDocument } from "./paths.js";

const documents: PathDocument[] = [
  { id: "folder", title: "Folder", parent: null, trashedAt: null },
  { id: "child", title: "Child", parent: "folder", trashedAt: null },
  { id: "twin-a", title: "Twin", parent: null, trashedAt: null },
  { id: "twin-b", title: "Twin", parent: null, trashedAt: null },
  { id: "gone", title: "Gone", parent: null, trashedAt: "2026-01-02T03:04:05.000Z" },
];

describe("document paths", () => {
  it("joins ancestor titles and the document title", () => {
    expect(pathOf(documents, "child")).toBe("Folder/Child");
    expect(pathOf(documents, "folder")).toBe("Folder");
  });

  it("prefers an id, then an exact path, and keeps twins ambiguous", () => {
    expect(resolveRef(documents, "child")).toEqual({ status: "one", document: documents[1] });
    expect(resolveRef(documents, "Folder/Child").status).toBe("one");
    expect(resolveRef(documents, "folder/child").status).toBe("one");
    expect(resolveRef(documents, "Twin").status).toBe("many");
    expect(resolveRef(documents, "Gone")).toEqual({ status: "none" });
    expect(resolveRef(documents, "Folder/")).toEqual({ status: "none" });
    expect(resolveRef(documents, "Missing")).toEqual({ status: "none" });
  });
});
