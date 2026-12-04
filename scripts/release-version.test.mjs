import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  assertReleaseVersion,
  compareVersions,
  displayHeadings,
  displayVersion,
  nextStableVersion,
  releaseDay,
} from "./release-version.mjs";

const script = fileURLToPath(new URL("./release-version.mjs", import.meta.url));

test("the release day is the date in Seoul", () => {
  assert.equal(releaseDay(new Date("2026-12-04T14:59:59Z")), "20261204");
  assert.equal(releaseDay(new Date("2026-12-04T15:00:00Z")), "20261205");
});

test("versions order from the old line through the date line", () => {
  const order = ["0.2.5", "20261204.0.0-beta.1", "20261204.0.0", "20261204.1.0-beta.1", "20261204.1.0", "20261205.0.0"];
  for (let i = 1; i < order.length; i++) {
    assert.ok(compareVersions(order[i - 1], order[i]) < 0, `${order[i - 1]} < ${order[i]}`);
  }
  assert.ok(compareVersions("20261204.0.0-beta.2", "20261204.0.0-beta.10") < 0);
});

test("the first release of a day is N = 0, the next one N + 1", () => {
  assert.equal(nextStableVersion("20261204", "v0.2.5"), "20261204.0.0");
  assert.equal(nextStableVersion("20261204", "v20261204.0.0"), "20261204.1.0");
  assert.equal(nextStableVersion("20261204", "v20261204.1.0"), "20261204.2.0");
  assert.equal(nextStableVersion("20261205", "v20261204.1.0"), "20261205.0.0");
});

test("a day before the latest release is refused", () => {
  assert.throws(() => nextStableVersion("20261203", "v20261204.0.0"), /not newer/);
});

test("a requested version must be a newer YYYYMMDD.N.0", () => {
  assert.equal(assertReleaseVersion("20261204.0.0", "v0.2.5"), "20261204.0.0");
  assert.throws(() => assertReleaseVersion("20261204.0.0", "v20261204.0.0"), /not newer/);
  for (const requested of ["0.2.6", "20261204.0", "20261204.0.1", "20261204.0.0-beta.1", "v20261204.0.0", ""]) {
    assert.throws(() => assertReleaseVersion(requested, "v0.2.5"), /YYYYMMDD\.N\.0/);
  }
});

test("a date version is shown without the trailing .0", () => {
  assert.equal(displayVersion("20261204.0.0"), "20261204.0");
  assert.equal(displayVersion("20261204.12.0"), "20261204.12");
  assert.equal(displayVersion("20261204.0.0-beta.3"), "20261204.0-beta.3");
  assert.equal(displayVersion("0.2.5"), "0.2.5");
  assert.equal(displayVersion("0.2.0"), "0.2.0");
});

test("changelog headings of the version are shown in the short form", () => {
  const text = "# Changelog\n\n## [20261204.0.0](https://example.com/compare) (2026-12-04)\n\n## [0.2.5](x)\n";
  assert.equal(
    displayHeadings(text, "20261204.0.0"),
    "# Changelog\n\n## [20261204.0](https://example.com/compare) (2026-12-04)\n\n## [0.2.5](x)\n",
  );
});

test("cli prints the next version for a given day", () => {
  const res = spawnSync(process.execPath, [script, "--next", "--day", "20261204", "--latest", "v20261204.0.0"], {
    encoding: "utf8",
  });
  assert.equal(res.status, 0, res.stderr);
  assert.equal(res.stdout, "20261204.1.0\n");
});
