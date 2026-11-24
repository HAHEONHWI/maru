import { describe, expect, it } from "vitest";
import { packPieces } from "./split.js";

describe("Notion body split", () => {
  it("packs pieces up to the byte limit", () => {
    expect(
      packPieces(
        [
          { markdown: "aa", words: "aa" },
          { markdown: "bb", words: "bb" },
          { markdown: "cc", words: "cc" },
        ],
        6,
      ),
    ).toEqual([
      { markdown: "aa\n\nbb", words: "aa\nbb" },
      { markdown: "cc", words: "cc" },
    ]);
  });

  it("splits one oversized piece on a character boundary", () => {
    expect(packPieces([{ markdown: "hello", words: "hello" }], 4).map((piece) => piece.markdown)).toEqual(["hell", "o"]);
    expect(packPieces([{ markdown: "aé", words: "aé" }], 2).map((piece) => piece.markdown)).toEqual(["a", "é"]);
  });
});
