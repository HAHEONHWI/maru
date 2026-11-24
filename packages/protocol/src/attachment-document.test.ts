import { describe, expect, it } from "vitest";
import { attachment, documentRecord } from "./model.js";
import { parse } from "./schema.js";

const at = "2026-01-02T03:04:05.000Z";

const document = {
  id: "doc-1",
  kind: "page",
  parent: null,
  position: "a0",
  title: "Plan",
  props: {},
  schema: null,
  views: null,
  updateSeq: 0,
  updated: at,
  trashedAt: null,
};

const file = {
  media: "a".repeat(64),
  name: "plan.md",
  type: "text/markdown",
  size: 4,
};

describe("a document on an attachment", () => {
  it("parses an attachment with and without a document id", () => {
    expect(parse(attachment, file).ok).toBe(true);
    const linked = parse(attachment, { ...file, document: "doc-1" });
    expect(linked.ok).toBe(true);
    if (linked.ok) expect(linked.value.document).toBe("doc-1");
    expect(parse(attachment, { ...file, extra: true }).ok).toBe(false);
  });

  it("parses a document row with or without conversation and name", () => {
    expect(parse(documentRecord, document).ok).toBe(true);
    const linked = parse(documentRecord, {
      ...document,
      conversation: "conv-1",
      name: "plan.md",
    });
    expect(linked.ok).toBe(true);
    if (linked.ok) {
      expect(linked.value.conversation).toBe("conv-1");
      expect(linked.value.name).toBe("plan.md");
    }
    expect(
      parse(documentRecord, { ...document, conversation: null, name: null }).ok,
    ).toBe(true);
    expect(parse(documentRecord, { ...document, extra: true }).ok).toBe(false);
  });
});
