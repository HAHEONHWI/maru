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

  it("drops Notion markup and keeps literal stars", () => {
    expect(plainText("> [!info] 💡 Watch\n> More")).toBe("💡 Watch More");
    expect(plainText("- [ ] Open\n- [x] Done")).toBe("Open Done");
    expect(plainText("$$e=mc^2$$ and $a$")).toBe("e=mc^2 and a");
    expect(plainText("<details><summary>Toggle</summary>\n\nHidden\n\n</details>")).toBe("Toggle Hidden");
    expect(plainText("| Name | Value |\n| --- | --- |\n| A | line1<br>line2 |")).toBe("Name Value A line1 line2");
    expect(plainText("a \\* b")).toBe("a * b");
    expect(plainText("```ts\na * b\n```")).toBe("a * b");
    expect(textMatches("a * b", "a \\* b")).toBe(true);
  });
});
