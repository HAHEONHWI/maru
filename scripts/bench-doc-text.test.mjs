import assert from "node:assert/strict";
import { test } from "node:test";
import { largeDocx, largeXlsx, parseArgs } from "./bench-doc-text.mjs";

test("parseArgs reads the options and keeps the defaults", () => {
  assert.deepEqual(parseArgs([]), { runs: 5, json: null });
  assert.deepEqual(parseArgs(["--runs", "2", "--json", "out.json"]), {
    runs: 2,
    json: "out.json",
  });
  assert.throws(() => parseArgs(["--runs", "0"]), /positive whole number/);
  assert.throws(() => parseArgs(["--fast"]), /unknown option/);
});

test("the generated files have one paragraph or row per requested item", () => {
  const entries = (made) => {
    let captured = null;
    made((files) => {
      captured = files;
      return Buffer.alloc(0);
    });
    return captured;
  };
  const docx = entries((zip) => largeDocx(zip, 3));
  assert.equal(docx["word/document.xml"].match(/<w:p>/g).length, 3);
  const xlsx = entries((zip) => largeXlsx(zip, 4));
  assert.equal(xlsx["xl/worksheets/sheet1.xml"].match(/<row /g).length, 4);
  assert.equal(xlsx["xl/worksheets/sheet1.xml"].match(/<c /g).length, 32);
});
