import { describe, expect, it } from "vitest";
import { plainText, textMatches, whitespaceNormalize } from "./plaintext.js";

describe("import plain text", () => {
  it("collapses whitespace and keeps link labels", () => {
    expect(whitespaceNormalize("  a \n\n b\t")).toBe("a b");
    const body = "Ship the documents.\n\n[Tasks](maru://source/col-tasks)";
    expect(plainText(body)).toBe("Ship the documents. Tasks");
    expect(textMatches("Ship the documents. Tasks", body)).toBe(true);
    expect(textMatches("Ship the documents. Tasks edited", body)).toBe(false);
  });

  it("drops heading marks, quotes, and list markers", () => {
    expect(plainText("# Title\n\n> quoted\n\n- item\n\n1. step")).toBe("Title quoted item step");
  });
});
