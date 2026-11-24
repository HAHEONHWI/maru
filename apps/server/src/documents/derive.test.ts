import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { deriveBody } from "./derive-body.js";
import { deriveProps, replaceProps, yToJson } from "./derive-props.js";
import { deriveTitle } from "./derive-title.js";
import { deriveDocument } from "./derive.js";

describe("derive", () => {
  it("keeps the first line of the title and leaves the Y.Text as it was", () => {
    const doc = new Y.Doc({ gc: true });
    doc.getText("title").insert(0, "Hello\r\nWorld");
    expect(deriveTitle(doc.getText("title").toJSON())).toBe("Hello");
    const composed = "계획";
    expect(deriveTitle(`${composed.normalize("NFD")}\nnext`)).toBe(composed);
    expect(deriveDocument(doc).title).toBe("Hello");
    expect(doc.getText("title").toJSON()).toBe("Hello\r\nWorld");
    expect(deriveBody("same")).toBe("same");
    expect(deriveDocument(doc).body).toBe("");
  });

  it("stores props as stable JSON and reads them back", () => {
    const doc = new Y.Doc({ gc: true });
    const props = doc.getMap("props");
    replaceProps(props, { b: 1, a: { d: true, c: null }, tags: ["b", "a"] });
    expect(deriveProps(props)).toBe('{"a":{"c":null,"d":true},"b":1,"tags":["b","a"]}');
    expect(yToJson(props)).toEqual({ b: 1, a: { d: true, c: null }, tags: ["b", "a"] });
    expect(deriveDocument(new Y.Doc({ gc: true }))).toEqual({ title: "", body: "", props: "{}", schema: null, views: null });
  });

  it("derives a document loaded from an update without writing one", () => {
    const source = new Y.Doc({ gc: true });
    source.transact(() => {
      source.getText("title").insert(0, "Hello\nthere");
      source.getText("body").insert(0, "loaded");
      replaceProps(source.getMap("props"), { b: 1, a: "z" });
    });
    const update = Y.encodeStateAsUpdate(source);
    const doc = new Y.Doc({ gc: true });
    Y.applyUpdate(doc, update);
    expect(deriveDocument(doc)).toEqual({ title: "Hello", body: "loaded", props: '{"a":"z","b":1}', schema: null, views: null });
    expect(Buffer.from(Y.encodeStateAsUpdate(doc)).equals(Buffer.from(update))).toBe(true);
  });
});
