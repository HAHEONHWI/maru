import { describe, expect, it } from "vitest";
import { mediaLabel } from "./store.js";

describe("mediaLabel", () => {
  it("stores a Korean file name as NFC", () => {
    const composed = "계획.md";
    const decomposed = composed.normalize("NFD");
    expect(decomposed).not.toBe(composed);
    expect(mediaLabel(decomposed, "name")).toBe(composed);
    expect(mediaLabel(`  ${decomposed}  `, "name")).toBe(composed);
    expect(mediaLabel("plain.txt", "name")).toBe("plain.txt");
  });
});
