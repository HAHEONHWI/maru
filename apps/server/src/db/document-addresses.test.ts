import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { rewriteYState } from "./document-addresses.js";

describe("rewriteYState", () => {
  it("rewrites an address inside a Yjs document and leaves the other text", () => {
    const doc = new Y.Doc();
    doc.getText("body").insert(0, "See maru://note/kept-1 today");
    doc.getMap("props").set("see", "maru://note/kept-1");
    const next = rewriteYState(Y.encodeStateAsUpdate(doc));
    doc.destroy();
    if (next === null) throw new Error("expected a rewrite");
    const loaded = new Y.Doc();
    Y.applyUpdate(loaded, next);
    expect(loaded.getText("body").toJSON()).toBe("See maru://document/kept-1 today");
    expect(loaded.getMap("props").get("see")).toBe("maru://document/kept-1");
    loaded.destroy();
  });

  it("returns null when the document has no old address", () => {
    const doc = new Y.Doc();
    doc.getText("body").insert(0, "plain");
    expect(rewriteYState(Y.encodeStateAsUpdate(doc))).toBeNull();
    doc.destroy();
  });
});
