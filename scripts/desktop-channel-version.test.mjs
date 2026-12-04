import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  checkRequestedVersion,
  compareVersions,
  computeChannelVersion,
  feedsBehindStable,
  fetchPublishedVersions,
  nextChannelVersion,
} from "./desktop-channel-version.mjs";

test("cli rejects an unknown channel before any request", () => {
  const script = fileURLToPath(
    new URL("./desktop-channel-version.mjs", import.meta.url),
  );
  const res = spawnSync(process.execPath, [script, "canary"], {
    encoding: "utf8",
  });
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /usage/);
});

const DAY = "20261204";

test("the first beta of a day starts at N = 0 and K = 1", () => {
  assert.equal(
    nextChannelVersion({ day: DAY, channel: "beta", stable: ["0.2.5"], published: ["0.3.0-beta.2"] }),
    "20261204.0.0-beta.1",
  );
  assert.equal(nextChannelVersion({ day: DAY, channel: "beta", stable: [], published: [] }), "20261204.0.0-beta.1");
});

test("the same base continues at K + 1", () => {
  assert.equal(
    nextChannelVersion({
      day: DAY,
      channel: "beta",
      stable: ["0.2.5"],
      published: ["20261204.0.0-beta.9"],
    }),
    "20261204.0.0-beta.10",
  );
});

test("a beta after a stable of the same day takes the next N", () => {
  assert.equal(
    nextChannelVersion({
      day: DAY,
      channel: "beta",
      stable: ["20261204.0.0"],
      published: ["20261204.0.0-beta.3"],
    }),
    "20261204.1.0-beta.1",
  );
});

test("a new day starts again at N = 0", () => {
  assert.equal(
    nextChannelVersion({
      day: "20261205",
      channel: "beta",
      stable: ["20261204.1.0"],
      published: ["20261204.2.0-beta.4"],
    }),
    "20261205.0.0-beta.1",
  );
});

test("feed newer than base fails instead of going backwards", () => {
  assert.throws(
    () =>
      nextChannelVersion({ day: DAY, channel: "beta", stable: [], published: ["20261205.0.0-beta.1"] }),
    /newer than base/,
  );
});

test("unrecognised published version fails", () => {
  assert.throws(() => nextChannelVersion({ day: DAY, channel: "beta", stable: [], published: ["v0.7"] }));
});

function fakeFetch(responses) {
  const seen = [];
  const impl = async (url) => {
    seen.push(url);
    const r = responses[url.slice(url.lastIndexOf("/") + 1)];
    if (r instanceof Error) throw r;
    return { status: r.status, text: async () => r.body ?? "" };
  };
  return { impl, seen };
}

test("reads the mac feed of the channel", async () => {
  const { impl, seen } = fakeFetch({
    "latest-mac.yml": {
      status: 200,
      body: "version: 0.7.0-beta.28\nfiles: []\n",
    },
  });
  assert.deepEqual(await fetchPublishedVersions("beta", impl), [
    "0.7.0-beta.28",
  ]);
  assert.deepEqual(seen, [
    "https://releases.maru.chaeyn.com/desktop/0/beta/latest-mac.yml",
  ]);
});

test("clean 404 on every feed file means nothing published", async () => {
  const { impl } = fakeFetch({
    "latest-mac.yml": { status: 404, body: "<!doctype html>" },
  });
  assert.deepEqual(await fetchPublishedVersions("beta", impl), []);
});

test("network error fails", async () => {
  const { impl } = fakeFetch({
    "latest-mac.yml": new TypeError("fetch failed"),
  });
  await assert.rejects(fetchPublishedVersions("beta", impl), /fetch failed/);
});

test("non-404 error status fails", async () => {
  const { impl } = fakeFetch({
    "latest-mac.yml": { status: 503 },
  });
  await assert.rejects(fetchPublishedVersions("beta", impl), /HTTP 503/);
});

test("feed without a version field fails", async () => {
  const { impl } = fakeFetch({
    "latest-mac.yml": { status: 200, body: "files: []\n" },
  });
  await assert.rejects(
    fetchPublishedVersions("beta", impl),
    /no version field/,
  );
});

function feedFetch(feeds) {
  const seen = [];
  const impl = async (url) => {
    seen.push(url);
    const dir = url.split("/").at(-2);
    const version = feeds[dir];
    if (version === undefined) return { status: 404, text: async () => "" };
    return { status: 200, text: async () => `version: ${version}\n` };
  };
  return { impl, seen };
}

test("stable feed is read from desktop/0/latest", async () => {
  const { impl, seen } = feedFetch({ latest: "0.6.0" });
  assert.deepEqual(await fetchPublishedVersions("stable", impl), ["0.6.0"]);
  assert.deepEqual(seen, [
    "https://releases.maru.chaeyn.com/desktop/0/latest/latest-mac.yml",
  ]);
});

test("beta numbers from the stable and beta feeds", async () => {
  const before = feedFetch({ latest: "0.2.5", beta: "20261204.0.0-beta.1" });
  assert.equal(
    (await computeChannelVersion({ channel: "beta", day: DAY, fetchImpl: before.impl })).version,
    "20261204.0.0-beta.2",
  );
  const after = feedFetch({ latest: "20261204.0.0", beta: "20261204.0.0" });
  assert.equal(
    (await computeChannelVersion({ channel: "beta", day: DAY, fetchImpl: after.impl })).version,
    "20261204.1.0-beta.1",
  );
});

test("unreachable more-stable feed fails the beta version", async () => {
  const impl = async (url) => {
    if (url.includes("/desktop/0/latest/")) throw new TypeError("fetch failed");
    return { status: 404, text: async () => "" };
  };
  await assert.rejects(computeChannelVersion({ channel: "beta", day: DAY, fetchImpl: impl }), /fetch failed/);
});

test("a stable release falls through to the Beta feed when it is older or empty", async () => {
  const { impl } = feedFetch({ beta: "0.3.0-beta.6" });
  assert.deepEqual(await feedsBehindStable("20261204.0.0", impl), ["beta"]);
  const same = feedFetch({ beta: "20261204.0.0-beta.2" });
  assert.deepEqual(await feedsBehindStable("20261204.0.0", same.impl), ["beta"]);
  const empty = feedFetch({});
  assert.deepEqual(await feedsBehindStable("20261204.0.0", empty.impl), ["beta"]);
});

test("the Beta feed already at or past the stable release keeps its own build", async () => {
  const { impl } = feedFetch({ beta: "20261204.1.0-beta.1" });
  assert.deepEqual(await feedsBehindStable("20261204.0.0", impl), []);
});

test("only a stable version falls through, and an unreadable feed fails", async () => {
  await assert.rejects(
    feedsBehindStable("20261204.0.0-beta.6", feedFetch({}).impl),
    /not a stable version/,
  );
  const { impl } = fakeFetch({ "latest-mac.yml": { status: 503 } });
  await assert.rejects(feedsBehindStable("20261204.0.0", impl), /HTTP 503/);
});

test("compareVersions orders base, then pre-release before stable, then number", () => {
  assert.ok(compareVersions("20261204.0.0-beta.1", "0.2.5") > 0);
  assert.ok(compareVersions("20261204.0.0-beta.20", "20261204.0.0") < 0);
  assert.ok(compareVersions("20261204.1.0-beta.2", "20261204.1.0-beta.10") < 0);
  assert.equal(compareVersions("20261204.0.0", "20261204.0.0"), 0);
});

test("a requested beta version newer than every feed is used as is", () => {
  assert.equal(
    checkRequestedVersion({
      channel: "beta",
      requested: "20261204.1.0-beta.1",
      published: ["20261204.0.0", "0.3.0-beta.2"],
    }),
    "20261204.1.0-beta.1",
  );
});

test("a requested beta version is refused when it is not newer or not a dated beta", () => {
  for (const requested of ["20261204.0.0-beta.20", "20261204.1.0-beta.1"]) {
    assert.throws(
      () =>
        checkRequestedVersion({
          channel: "beta",
          requested,
          published: ["20261204.0.0", "20261204.1.0-beta.1"],
        }),
      /not newer/,
    );
  }
  for (const requested of ["0.2.6-beta.1", "20261204.0.0", "20261204.0.0-nightly.1", "20261204.0.0-beta.0", "x"]) {
    assert.throws(
      () => checkRequestedVersion({ channel: "beta", requested, published: [] }),
      /must look like/,
    );
  }
});
