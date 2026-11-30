import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  channelBase,
  checkRequestedVersion,
  compareVersions,
  computeChannelVersion,
  feedsBehindStable,
  fetchPublishedVersions,
  nextChannelVersion,
  nextMinorBase,
  nextPatchBase,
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

test("next minor base", () => {
  assert.equal(nextMinorBase("0.6.0"), "0.7.0");
  assert.equal(nextMinorBase("1.9.3"), "1.10.0");
  assert.throws(() => nextMinorBase("oops"));
});

test("next patch base", () => {
  assert.equal(nextPatchBase("0.7.0"), "0.7.1");
  assert.throws(() => nextPatchBase("0.7"));
});

test("base stays at the package floor while nothing more stable shipped it", () => {
  assert.equal(channelBase({ floor: "0.7.0", promoted: [] }), "0.7.0");
  assert.equal(
    channelBase({ floor: "0.7.0", promoted: ["0.6.0", "0.6.0"] }),
    "0.7.0",
  );
});

test("a beta or stable at the base moves the base to the next patch", () => {
  assert.equal(
    channelBase({ floor: "0.7.0", promoted: ["0.7.0-beta.1", "0.6.0"] }),
    "0.7.1",
  );
  assert.equal(channelBase({ floor: "0.7.0", promoted: ["0.7.0"] }), "0.7.1");
  assert.equal(
    channelBase({ floor: "0.7.0", promoted: ["0.7.1-beta.2"] }),
    "0.7.2",
  );
});

test("a package bump past the shipped base wins", () => {
  assert.equal(
    channelBase({ floor: "0.8.0", promoted: ["0.7.0-beta.1"] }),
    "0.8.0",
  );
});

test("unrecognised promoted version fails", () => {
  assert.throws(() => channelBase({ floor: "0.7.0", promoted: ["garbage"] }));
});

test("same base continues at published n + 1", () => {
  const published = ["0.7.0-beta.28", "0.7.0-beta.27"];
  assert.equal(
    nextChannelVersion({ base: "0.7.0", channel: "beta", published }),
    "0.7.0-beta.29",
  );
});

test("new base restarts at 1", () => {
  const published = ["0.7.0-beta.28"];
  assert.equal(
    nextChannelVersion({ base: "0.8.0", channel: "beta", published }),
    "0.8.0-beta.1",
  );
});

test("nothing published starts at 1", () => {
  assert.equal(
    nextChannelVersion({ base: "0.7.0", channel: "beta", published: [] }),
    "0.7.0-beta.1",
  );
});

test("feed newer than base fails instead of going backwards", () => {
  assert.throws(() =>
    nextChannelVersion({
      base: "0.7.0",
      channel: "beta",
      published: ["0.8.0-beta.3"],
    }),
  );
});

test("unrecognised published version fails", () => {
  assert.throws(() =>
    nextChannelVersion({
      base: "0.7.0",
      channel: "beta",
      published: ["v0.7"],
    }),
  );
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

test("beta continues its own base until stable ships it", async () => {
  const before = feedFetch({ latest: "0.6.0", beta: "0.7.0-beta.1" });
  assert.equal(
    (
      await computeChannelVersion({
        channel: "beta",
        packageVersion: "0.6.0",
        fetchImpl: before.impl,
      })
    ).version,
    "0.7.0-beta.2",
  );
  const after = feedFetch({ latest: "0.7.0", beta: "0.7.0-beta.2" });
  assert.equal(
    (
      await computeChannelVersion({
        channel: "beta",
        packageVersion: "0.6.0",
        fetchImpl: after.impl,
      })
    ).version,
    "0.7.1-beta.1",
  );
});

test("unreachable more-stable feed fails the beta version", async () => {
  const impl = async (url) => {
    if (url.includes("/desktop/0/latest/")) throw new TypeError("fetch failed");
    return { status: 404, text: async () => "" };
  };
  await assert.rejects(
    computeChannelVersion({
      channel: "beta",
      packageVersion: "0.6.0",
      fetchImpl: impl,
    }),
    /fetch failed/,
  );
});

test("before the first stable release a channel builds the package version itself", async () => {
  const feeds = {
    "0/latest/latest-mac.yml": null,
    "0/beta/latest-mac.yml": "version: 0.2.0-beta.3",
  };
  const fetchImpl = async (url) => {
    const key = url.replace("https://releases.maru.chaeyn.com/desktop/", "");
    const body = feeds[key];
    return body == null
      ? { status: 404 }
      : { status: 200, text: async () => body };
  };
  const r = await computeChannelVersion({
    channel: "beta",
    packageVersion: "0.1.0",
    fetchImpl,
  });
  assert.equal(r.version, "0.1.0-beta.1");
});

test("after a stable release a channel moves to the next minor and refuses a newer feed", async () => {
  assert.throws(() =>
    nextChannelVersion({
      base: "0.2.0",
      channel: "beta",
      published: ["0.3.0-beta.1"],
    }),
  );
  assert.equal(
    nextChannelVersion({
      base: "0.1.0",
      channel: "beta",
      published: ["0.2.0-beta.3", "0.1.0-beta.1"],
      restart: true,
    }),
    "0.1.0-beta.2",
  );
});

test("a stable release falls through to the Beta feed when it is older or empty", async () => {
  const { impl } = feedFetch({ beta: "0.1.0-beta.6" });
  assert.deepEqual(await feedsBehindStable("0.1.0", impl), ["beta"]);
  const empty = feedFetch({});
  assert.deepEqual(await feedsBehindStable("0.1.0", empty.impl), ["beta"]);
});

test("the Beta feed already at or past the stable release keeps its own build", async () => {
  const { impl } = feedFetch({ beta: "0.2.0-beta.1" });
  assert.deepEqual(await feedsBehindStable("0.1.0", impl), []);
});

test("only a stable version falls through, and an unreadable feed fails", async () => {
  await assert.rejects(
    feedsBehindStable("0.1.0-beta.6", feedFetch({}).impl),
    /not a stable version/,
  );
  const { impl } = fakeFetch({ "latest-mac.yml": { status: 503 } });
  await assert.rejects(feedsBehindStable("0.1.0", impl), /HTTP 503/);
});

test("compareVersions orders base, then pre-release before stable, then number", () => {
  assert.ok(compareVersions("0.2.1-beta.1", "0.2.0") > 0);
  assert.ok(compareVersions("0.2.0-beta.20", "0.2.0") < 0);
  assert.ok(compareVersions("0.2.1-beta.2", "0.2.1-beta.10") < 0);
  assert.equal(compareVersions("0.2.0", "0.2.0"), 0);
});

test("a requested beta version newer than every feed is used as is", () => {
  assert.equal(
    checkRequestedVersion({
      channel: "beta",
      requested: "0.2.1-beta.1",
      published: ["0.2.0", "0.2.0"],
    }),
    "0.2.1-beta.1",
  );
});

test("a requested beta version is refused when it is not newer or not a beta", () => {
  for (const requested of ["0.2.0-beta.20", "0.2.1-beta.1"]) {
    assert.throws(
      () =>
        checkRequestedVersion({
          channel: "beta",
          requested,
          published: ["0.2.0", "0.2.1-beta.1"],
        }),
      /not newer/,
    );
  }
  for (const requested of ["0.2.1", "0.2.1-nightly.1", "0.2.1-beta.0", "x"]) {
    assert.throws(
      () => checkRequestedVersion({ channel: "beta", requested, published: [] }),
      /must look like/,
    );
  }
});
