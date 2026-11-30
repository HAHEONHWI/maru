#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const CHANNELS = ["beta"];
export const RELEASES_URL = "https://releases.maru.chaeyn.com/desktop";
const FEED_DIRS = { beta: "0/beta", stable: "0/latest" };
export const MORE_STABLE = { beta: ["stable"] };
const FEED_FILES = ["latest-mac.yml"];

function parseBase(base) {
  const parts = String(base ?? "")
    .split(".")
    .map((part) => Number.parseInt(part, 10));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    throw new Error(`invalid base version: ${base}`);
  }
  return parts;
}

export function nextMinorBase(packageVersion) {
  const parts = String(packageVersion ?? "")
    .split(".")
    .map((part) => Number.parseInt(part, 10));
  if (parts.length < 2 || parts.some((n) => !Number.isFinite(n))) {
    throw new Error(`invalid desktop package version: ${packageVersion}`);
  }
  const [major, minor] = parts;
  return `${major}.${minor + 1}.0`;
}

export function nextPatchBase(base) {
  const [major, minor, patch] = parseBase(base);
  return `${major}.${minor}.${patch + 1}`;
}

function parseVersion(version) {
  const match = /^(\d+\.\d+\.\d+)(?:-([a-z]+)\.(\d+))?$/.exec(version);
  if (!match) return null;
  if (match[2] === undefined)
    return { base: match[1], channel: "stable", n: 0 };
  return { base: match[1], channel: match[2], n: Number(match[3]) };
}

function parseOrThrow(version) {
  const parsed = parseVersion(version);
  if (!parsed) throw new Error(`unrecognised published version: ${version}`);
  return parsed;
}

function compareBase(a, b) {
  const pa = parseBase(a);
  const pb = parseBase(b);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

/** @param {{ floor: string, promoted: string[] }} input */
export function channelBase({ floor, promoted }) {
  let base = floor;
  for (const version of promoted) {
    const next = nextPatchBase(parseOrThrow(version).base);
    if (compareBase(next, base) > 0) base = next;
  }
  return base;
}

/**
 * Before the first stable release of a version line, a channel builds that version itself
 * (0.1.0-beta.N), not the next minor. Builds of an older numbering left in the feed are
 * then ignored instead of refused.
 * @param {{ base: string, channel: string, published: string[], restart?: boolean }} input
 */
export function nextChannelVersion({
  base,
  channel,
  published,
  restart = false,
}) {
  let n = 0;
  for (const version of published) {
    const parsed = parseOrThrow(version);
    const order = compareBase(parsed.base, base);
    if (order > 0) {
      if (restart) continue;
      throw new Error(`feed already has ${version}, newer than base ${base}`);
    }
    if (order === 0 && parsed.channel === channel) n = Math.max(n, parsed.n);
  }
  return `${base}-${channel}.${n + 1}`;
}

export async function fetchPublishedVersions(channel, fetchImpl = fetch) {
  const dir = FEED_DIRS[channel];
  if (!dir) throw new Error(`unknown channel: ${channel}`);
  const versions = [];
  for (const file of FEED_FILES) {
    const url = `${RELEASES_URL}/${dir}/${file}`;
    const res = await fetchImpl(url, { cache: "no-store" });
    if (res.status === 404) continue;
    if (res.status !== 200) throw new Error(`GET ${url}: HTTP ${res.status}`);
    const match = /^version:\s*['"]?([^'"\s]+)/m.exec(await res.text());
    if (!match) throw new Error(`GET ${url}: no version field`);
    versions.push(match[1]);
  }
  return versions;
}

export async function computeChannelVersion({
  channel,
  packageVersion,
  fetchImpl = fetch,
}) {
  const stable = await fetchPublishedVersions("stable", fetchImpl);
  const restart = stable.length === 0;
  const floor = restart
    ? normalBase(packageVersion)
    : nextMinorBase(packageVersion);
  const promoted = [];
  for (const other of MORE_STABLE[channel]) {
    promoted.push(...(await fetchPublishedVersions(other, fetchImpl)));
  }
  const base = restart ? floor : channelBase({ floor, promoted });
  const published = await fetchPublishedVersions(channel, fetchImpl);
  return {
    floor,
    promoted,
    base,
    published,
    version: nextChannelVersion({ base, channel, published, restart }),
  };
}

export async function feedsBehindStable(stable, fetchImpl = fetch) {
  const target = parseOrThrow(stable);
  if (target.channel !== "stable")
    throw new Error(`not a stable version: ${stable}`);
  const behind = [];
  for (const channel of CHANNELS) {
    const published = (await fetchPublishedVersions(channel, fetchImpl)).map(
      parseOrThrow,
    );
    const older = published.every((v) => {
      const order = compareBase(v.base, target.base);
      return order < 0 || (order === 0 && v.channel !== "stable");
    });
    if (older) behind.push(channel);
  }
  return behind;
}

export function compareVersions(a, b) {
  const pa = parseOrThrow(a);
  const pb = parseOrThrow(b);
  const base = compareBase(pa.base, pb.base);
  if (base !== 0) return base;
  if (pa.channel === "stable" || pb.channel === "stable") {
    return Number(pa.channel === "stable") - Number(pb.channel === "stable");
  }
  return pa.n - pb.n;
}

/** @param {{ channel: string, requested: string, published: string[] }} input */
export function checkRequestedVersion({ channel, requested, published }) {
  const parsed = parseVersion(String(requested ?? "").trim());
  if (!parsed || parsed.channel !== channel || parsed.n < 1) {
    throw new Error(
      `requested version must look like X.Y.Z-${channel}.N: ${requested}`,
    );
  }
  const version = String(requested).trim();
  const newest = published.filter((v) => compareVersions(v, version) >= 0);
  if (newest.length > 0) {
    throw new Error(
      `requested version ${version} is not newer than published ${newest.join(", ")}`,
    );
  }
  return version;
}

export async function requestedChannelVersion({
  channel,
  requested,
  fetchImpl = fetch,
}) {
  const published = [];
  for (const feed of [channel, ...MORE_STABLE[channel]]) {
    published.push(...(await fetchPublishedVersions(feed, fetchImpl)));
  }
  return checkRequestedVersion({ channel, requested, published });
}

function normalBase(packageVersion) {
  const base = String(packageVersion ?? "").split("-")[0];
  parseBase(base);
  return base;
}

async function main() {
  const channel = process.argv[2] ?? "";
  if (channel === "behind") {
    const behind = await feedsBehindStable(process.argv[3] ?? "");
    process.stdout.write(behind.map((c) => `${c}\n`).join(""));
    return;
  }
  if (!CHANNELS.includes(channel)) {
    throw new Error(
      "usage: desktop-channel-version.mjs beta [--version X.Y.Z-beta.N] | behind <stable-version>",
    );
  }
  if (process.argv[3] === "--version") {
    const version = await requestedChannelVersion({
      channel,
      requested: process.argv[4] ?? "",
    });
    console.error(`requested ${channel} version ${version}`);
    process.stdout.write(`${version}\n`);
    return;
  }
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const pkg = JSON.parse(
    readFileSync(join(root, "apps/desktop/package.json"), "utf8"),
  );
  const r = await computeChannelVersion({
    channel,
    packageVersion: pkg.version,
  });
  console.error(
    `package ${pkg.version} -> floor ${r.floor}; ${MORE_STABLE[channel].join("+")} feeds [${r.promoted.join(", ")}] -> base ${r.base}; ${channel} feed [${r.published.join(", ")}]`,
  );
  process.stdout.write(`${r.version}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
