import assert from "node:assert/strict";
import { test } from "node:test";
import { assertReleaseVersion } from "./release-version.mjs";

test("accepts a newer patch, minor, and major", () => {
  assert.equal(assertReleaseVersion("0.2.2", "v0.2.1"), "0.2.2");
  assert.equal(assertReleaseVersion("0.3.0", "v0.2.9"), "0.3.0");
  assert.equal(assertReleaseVersion("1.0.0", "v0.9.9"), "1.0.0");
});

test("refuses the same or an older version", () => {
  assert.throws(() => assertReleaseVersion("0.2.1", "v0.2.1"), /not newer/);
  assert.throws(() => assertReleaseVersion("0.2.0", "v0.2.1"), /not newer/);
  assert.throws(() => assertReleaseVersion("0.1.9", "v0.2.1"), /not newer/);
});

test("refuses a value that is not X.Y.Z", () => {
  assert.throws(() => assertReleaseVersion("0.2.2-beta.1", "v0.2.1"), /X\.Y\.Z/);
  assert.throws(() => assertReleaseVersion("v0.2.2", "v0.2.1"), /X\.Y\.Z/);
  assert.throws(() => assertReleaseVersion("", "v0.2.1"), /X\.Y\.Z/);
});

test("compares numbers, not strings", () => {
  assert.equal(assertReleaseVersion("0.10.0", "v0.9.0"), "0.10.0");
  assert.throws(() => assertReleaseVersion("0.9.0", "v0.10.0"), /not newer/);
});
