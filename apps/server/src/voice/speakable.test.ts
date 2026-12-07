import { describe, expect, it } from "vitest";
import { SENTENCE_MAX, speakableSentences } from "./speakable.js";

describe("speakable sentences", () => {
  it("splits a reply into sentences at sentence ends and line breaks", () => {
    expect(speakableSentences("안녕하세요. 회의는 세 시에 시작합니다!\nReady? Yes.")).toEqual([
      "안녕하세요.",
      "회의는 세 시에 시작합니다!",
      "Ready?",
      "Yes.",
    ]);
  });

  it("drops code blocks, addresses, images, and Markdown marks but keeps link words", () => {
    const reply = [
      "## Summary",
      "",
      "- **Bold** item with `code` and a [design doc](https://example.com/doc).",
      "> Quoted _text_.",
      "1. See https://example.com/x for more.",
      "![chart](https://example.com/chart.png)",
      "```ts",
      "const secret = 1;",
      "```",
      "---",
      "| a | b |",
      "Done.",
    ].join("\n");
    expect(speakableSentences(reply)).toEqual([
      "Summary",
      "Bold item with code and a design doc.",
      "Quoted text.",
      "See for more.",
      "a b",
      "Done.",
    ]);
  });

  it("cuts a long sentence at the last comma or space before 200 characters", () => {
    const long = `${"word ".repeat(30)}tail, ${"more ".repeat(30)}end`;
    const parts = speakableSentences(long);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(SENTENCE_MAX);
    expect(parts[0]?.endsWith("tail,")).toBe(true);
    expect(parts.join(" ")).toBe(long);
    const unbroken = "가".repeat(450);
    expect(speakableSentences(unbroken)).toEqual(["가".repeat(200), "가".repeat(200), "가".repeat(50)]);
  });

  it("finds nothing to speak in code or punctuation alone", () => {
    expect(speakableSentences("```\nnpm run check\n```")).toEqual([]);
    expect(speakableSentences("... --- !!")).toEqual([]);
    expect(speakableSentences("https://example.com")).toEqual([]);
  });
});
