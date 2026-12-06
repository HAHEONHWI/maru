import { describe, expect, it } from "vitest";
import { estimateTokens } from "./tokens.js";

describe("estimateTokens", () => {
  it("counts four ASCII characters as one token", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("abcd")).toBe(1);
    expect(estimateTokens("abcde")).toBe(2);
    expect(estimateTokens("a".repeat(4_000))).toBe(1_000);
  });

  it("counts every other character as one token", () => {
    expect(estimateTokens("가나다라")).toBe(4);
    expect(estimateTokens("가".repeat(4_000))).toBe(4_000);
    expect(estimateTokens("abcd가나")).toBe(3);
  });
});
