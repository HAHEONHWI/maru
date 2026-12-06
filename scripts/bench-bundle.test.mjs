import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bytesBySource,
  ownerOf,
  parseArgs,
  startupScripts,
} from "./bench-bundle.mjs";

test("parseArgs reads the options and keeps the defaults", () => {
  assert.deepEqual(parseArgs([]), { top: 30, skipBuild: false });
  assert.deepEqual(parseArgs(["--skip-build", "--top", "5"]), {
    top: 5,
    skipBuild: true,
  });
  assert.throws(() => parseArgs(["--top", "0"]), /positive whole number/);
  assert.throws(() => parseArgs(["--fast"]), /unknown option/);
});

test("startupScripts lists the entry and its preloaded chunks, not the CSS", () => {
  const html = [
    '<script type="module" crossorigin src="./assets/index-a.js"></script>',
    '<link rel="modulepreload" crossorigin href="./assets/i18n-b.js">',
    '<link rel="stylesheet" crossorigin href="./assets/index-c.css">',
  ].join("\n");
  assert.deepEqual(startupScripts(html), [
    "assets/index-a.js",
    "assets/i18n-b.js",
  ]);
});

test("bytesBySource gives each source the characters its mappings cover", () => {
  const code = "aaaabbbbbb\ncc";
  const map = { sources: ["one.ts", "two.ts"], mappings: "AAAA,ICAA;AACA" };
  assert.deepEqual(
    [...bytesBySource(code, map)],
    [
      ["one.ts", 4],
      ["two.ts", 8],
    ],
  );
});

test("ownerOf names the package of a dependency and the path of an app file", () => {
  assert.equal(
    ownerOf("../../../../node_modules/@radix-ui/react-menu/dist/index.mjs"),
    "@radix-ui/react-menu",
  );
  assert.equal(ownerOf("../../node_modules/yaml/dist/index.js"), "yaml");
  assert.equal(
    ownerOf("../../src/renderer/assistant/store.ts"),
    "src/renderer/assistant/store.ts",
  );
});
