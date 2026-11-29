import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CompoundFile } from "./cfb.js";
import { compoundFile, filler, hwpFileHeader, sampleDocx, sampleHwp, sampleHwpx, samplePdf, sampleXlsx, zipFile } from "./fixtures.test-util.js";
import { DocTextError, documentText } from "./index.js";
import { parseCMap } from "./pdf.js";

function fixture(name: string): Buffer {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
}

describe("document text", () => {
  it("keeps the fixture files equal to their synthetic builders", () => {
    expect(fixture("notice.hwp").equals(sampleHwp())).toBe(true);
    expect(fixture("notice.hwpx").equals(sampleHwpx())).toBe(true);
    expect(fixture("plan.docx").equals(sampleDocx())).toBe(true);
    expect(fixture("budget.xlsx").equals(sampleXlsx())).toBe(true);
    expect(fixture("notice.pdf").equals(samplePdf())).toBe(true);
  });

  it("reads an HWP file: compressed BodyText sections, control characters, and a section in regular sectors", () => {
    const bytes = fixture("notice.hwp");
    const file = new CompoundFile(bytes);
    expect(file.read("BodyText/Section1").length).toBeGreaterThanOrEqual(4096);
    expect(file.read("BodyText/Section0").length).toBeLessThan(4096);
    const { kind, text } = documentText(bytes);
    expect(kind).toBe("hwp");
    const lines = text.split("\n");
    expect(lines.slice(0, 6)).toEqual(["회의 안내", "일시:\t12월 1일 오전 10시", "장소: 3층 회의실", "준비물: 노트북", "표 다음 문단", "부록"]);
    expect(text).toContain(filler(5, 400));
    expect(lines.at(-1)).toBe("끝.");
    expect(text).not.toMatch(/secd|cold|tbl/);
    expect(Array.from(text).filter((char) => char.charCodeAt(0) < 32 && char !== "\n" && char !== "\t")).toEqual([]);
  });

  it("reads an uncompressed HWP and refuses a password-protected one", () => {
    expect(documentText(sampleHwp(0)).text.startsWith("회의 안내\n일시:")).toBe(true);
    expect(() => documentText(sampleHwp(3))).toThrow(/password/);
  });

  it("falls back to the preview text of a distribution document", () => {
    const bytes = compoundFile({ FileHeader: hwpFileHeader(5), PrvText: Buffer.from("미리보기 본문", "utf16le") });
    expect(documentText(bytes)).toEqual({ kind: "hwp", text: "미리보기 본문" });
  });

  it("reads an HWPX file in section order with tabs, line breaks, table cells, entities, and CDATA", () => {
    const { kind, text } = documentText(fixture("notice.hwpx"));
    expect(kind).toBe("hwpx");
    expect(text).toBe(["회의 안내", "일시:\t12월 1일 & 오전 10시", "장소: 3층 회의실", "준비물: 노트북", "항목", "내용", "", "부록 <첨부>"].join("\n"));
  });

  it("reads DOCX text without tab stop definitions or deleted text", () => {
    expect(documentText(fixture("plan.docx"))).toEqual({
      kind: "docx",
      text: ["Quarterly plan", "Owner:\tTest Person", "First line", "Second line <draft>"].join("\n"),
    });
  });

  it("reads XLSX sheets in workbook order with shared, inline, boolean, and number cells", () => {
    expect(documentText(fixture("budget.xlsx"))).toEqual({
      kind: "xlsx",
      text: ["# Budget", "Item\tCost", "Paper\t\t12.5", "", "# Notes", "Due Friday\tTRUE"].join("\n"),
    });
  });

  it("reads PDF text from Flate content with a simple font and a ToUnicode CMap", () => {
    expect(documentText(fixture("notice.pdf"))).toEqual({
      kind: "pdf",
      text: ["Meeting notice (draft)", "Room 3", "회의안내"].join("\n"),
    });
  });

  it("parses bfrange targets that count up from a base", () => {
    const font = parseCMap("1 begincodespacerange <00> <FF> endcodespacerange 1 beginbfrange <41> <43> <0061> endbfrange");
    expect(font.width).toBe(1);
    expect([...(font.map?.values() ?? [])].join("")).toBe("abc");
  });

  it("passes plain UTF-8 text through and names what it cannot read", () => {
    expect(documentText(Buffer.from("﻿hello\n", "utf8"))).toEqual({ kind: "text", text: "hello\n" });
    expect(() => documentText(zipFile({ "a.txt": "x" }))).toThrow(DocTextError);
    expect(() => documentText(compoundFile({ WordDocument: Buffer.alloc(8) }))).toThrow(/not an HWP/);
    expect(() => documentText(Buffer.from([0, 1, 2, 0xff]))).toThrow(/HWP, HWPX, PDF/);
  });
});
