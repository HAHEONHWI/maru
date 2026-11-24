import { describe, expect, it } from "vitest";
import { contentDispositionInline, fileNameFromContentDisposition } from "./media.js";

const NAMES = ["노트-검색어-각도.md", "my file.md", "note 📄.md", "사진.png", "plain.txt"];

describe("content disposition", () => {
  it("keeps an ASCII name quoted and percent-encodes a name a header cannot carry", () => {
    expect(contentDispositionInline("plain.txt")).toBe('inline; filename="plain.txt"');
    expect(contentDispositionInline("my file.md")).toBe('inline; filename="my file.md"');
    expect(contentDispositionInline("100%.png")).toBe('inline; filename="100%.png"');

    for (const name of ["노트-검색어-각도.md", "note 📄.md", "사진.png"]) {
      const header = contentDispositionInline(name);
      expect(headerIsAscii(header)).toBe(true);
      expect(header).toContain("filename*=UTF-8''");
      expect(fileNameFromContentDisposition(header)).toBe(name);
    }
  });

  it("reads the stored name back for Korean, spaces, and emoji", () => {
    for (const name of NAMES) {
      expect(fileNameFromContentDisposition(contentDispositionInline(name))).toBe(name);
    }
    expect(fileNameFromContentDisposition(null)).toBe("");
    expect(fileNameFromContentDisposition('inline; filename="kept.md"')).toBe("kept.md");
  });

  it("returns an NFD Korean name as NFC", () => {
    const composed = "계획.md";
    const decomposed = composed.normalize("NFD");
    expect(decomposed).not.toBe(composed);
    expect(fileNameFromContentDisposition(contentDispositionInline(decomposed))).toBe(composed);
  });
});

/** A Content-Disposition value must be ASCII or `setHeader` throws. */
function headerIsAscii(header: string): boolean {
  for (let index = 0; index < header.length; index += 1) {
    if (header.charCodeAt(index) > 0x7e) return false;
  }
  return true;
}
