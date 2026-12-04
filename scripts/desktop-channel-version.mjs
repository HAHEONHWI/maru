#!/usr/bin/env node
import { fileURLToPath } from "node:url";
import { compareVersions, nextDayNumber, parseDateVersion, releaseDay } from "./release-version.mjs";

export { compareVersions };
export const CHANNELS = ["beta"];
export const RELEASES_URL = "https://releases.maru.chaeyn.com/desktop";
const FEED_DIRS = { beta: "0/beta", stable: "0/latest" };
export const MORE_STABLE = { beta: ["stable"] };
const FEED_FILES = ["latest-mac.yml"];

/** @param {{ day: string, channel: string, stable: string[], published: string[] }} input */
export function nextChannelVersion({ day, channel, stable, published }) {
  const n = nextDayNumber(day, stable);
  const base = `${day}.${n}.0`;
  let k = 0;
  for (const version of published) {
    if (compareVersions(version, base) > 0) {
      throw new Error(`feed already has ${version}, newer than base ${base}`);
    }
    const parsed = parseDateVersion(version);
    if (parsed?.day === day && parsed.n === n && parsed.channel === channel) k = Math.max(k, parsed.k);
  }
  return `${base}-${channel}.${k + 1}`;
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

export async function computeChannelVersion({ channel, day = releaseDay(), fetchImpl = fetch }) {
  const stable = [];
  for (const other of MORE_STABLE[channel]) {
    stable.push(...(await fetchPublishedVersions(other, fetchImpl)));
  }
  const published = await fetchPublishedVersions(channel, fetchImpl);
  return { day, stable, published, version: nextChannelVersion({ day, channel, stable, published }) };
}

export async function feedsBehindStable(stable, fetchImpl = fetch) {
  if (String(stable).includes("-")) {
    throw new Error(`not a stable version: ${stable}`);
  }
  const behind = [];
  for (const channel of CHANNELS) {
    const published = await fetchPublishedVersions(channel, fetchImpl);
    if (published.every((v) => compareVersions(v, stable) < 0)) behind.push(channel);
  }
  return behind;
}

/** @param {{ channel: string, requested: string, published: string[] }} input */
export function checkRequestedVersion({ channel, requested, published }) {
  const version = String(requested ?? "").trim();
  const parsed = parseDateVersion(version);
  if (!parsed || parsed.channel !== channel) {
    throw new Error(`requested version must look like YYYYMMDD.N.0-${channel}.K: ${requested}`);
  }
  const newest = published.filter((v) => compareVersions(v, version) >= 0);
  if (newest.length > 0) {
    throw new Error(`requested version ${version} is not newer than published ${newest.join(", ")}`);
  }
  return version;
}

export async function requestedChannelVersion({ channel, requested, fetchImpl = fetch }) {
  const published = [];
  for (const feed of [channel, ...MORE_STABLE[channel]]) {
    published.push(...(await fetchPublishedVersions(feed, fetchImpl)));
  }
  return checkRequestedVersion({ channel, requested, published });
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
      "usage: desktop-channel-version.mjs beta [--version YYYYMMDD.N.0-beta.K] | behind <stable-version>",
    );
  }
  if (process.argv[3] === "--version") {
    const version = await requestedChannelVersion({ channel, requested: process.argv[4] ?? "" });
    console.error(`requested ${channel} version ${version}`);
    process.stdout.write(`${version}\n`);
    return;
  }
  const r = await computeChannelVersion({ channel });
  console.error(
    `day ${r.day}; ${MORE_STABLE[channel].join("+")} feeds [${r.stable.join(", ")}]; ${channel} feed [${r.published.join(", ")}]`,
  );
  process.stdout.write(`${r.version}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
