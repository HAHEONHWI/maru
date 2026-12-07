import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { FRAME, decodePng, encodePng, renderIcons, shapeCoverage } from "./app-icons.mjs";

const build = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "apps",
  "desktop",
  "build",
);
const icons = renderIcons();

test("committed app icons match the shared frame", () => {
  for (const icon of icons) {
    const committed = decodePng(readFileSync(path.join(build, icon.out)));
    assert.equal(committed.width, FRAME.canvas, icon.id);
    assert.deepEqual(committed.pixels, icon.image.pixels, `${icon.id}: run node scripts/app-icons.mjs`);
  }
});

test("each icon has an opaque 824 px body, clear corners, and a shadow below", () => {
  const alpha = ({ pixels }, x, y) => pixels[(y * FRAME.canvas + x) * 4 + 3];
  for (const { id, image } of icons) {
    const row = Array.from({ length: FRAME.canvas }, (_, x) => alpha(image, x, 512));
    assert.equal(row.indexOf(255), 100, id);
    assert.equal(row.lastIndexOf(255), 923, id);
    assert.equal(alpha(image, 4, 4), 0, id);
    assert.ok(alpha(image, 512, 930) > 0, id);
    assert.ok(alpha(image, 512, 930) < 255 * FRAME.shadow.opacity, id);
  }
});

test("the body is opaque everywhere inside the frame", () => {
  const shape = shapeCoverage();
  for (const { id, image } of icons) {
    let gaps = 0;
    for (let i = 0; i < shape.length; i++) if (shape[i] >= 1 && image.pixels[i * 4 + 3] < 255) gaps++;
    assert.equal(gaps, 0, id);
  }
});

test("PNG encoding round-trips pixels", () => {
  const pixels = Uint8Array.from({ length: 3 * 2 * 4 }, (_, i) => (i * 37) & 255);
  const image = { width: 3, height: 2, pixels };
  assert.deepEqual(decodePng(encodePng(image)), image);
});
