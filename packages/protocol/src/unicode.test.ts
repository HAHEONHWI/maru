import { describe, expect, it } from "vitest";
import { nfc } from "./unicode.js";

describe("nfc", () => {
  it("composes an NFD Korean name and leaves an NFC name unchanged", () => {
    const composed = "계획.md";
    const decomposed = composed.normalize("NFD");
    expect(decomposed).not.toBe(composed);
    expect(nfc(decomposed)).toBe(composed);
    expect(nfc(composed)).toBe(composed);
    expect(nfc("plain.txt")).toBe("plain.txt");
  });
});
