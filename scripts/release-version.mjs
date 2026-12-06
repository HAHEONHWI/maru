#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const RELEASE_TIME_ZONE = "Asia/Seoul";
const DATE_VERSION = /^(\d{8})\.(0|[1-9]\d*)\.0(?:-(beta)\.([1-9]\d*))?$/;
const ANY_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([a-z]+)\.(0|[1-9]\d*))?$/;

export function releaseDay(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: RELEASE_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}${part("month")}${part("day")}`;
}

export function parseDateVersion(version) {
  const match = DATE_VERSION.exec(String(version ?? ""));
  if (!match) return null;
  return {
    day: match[1],
    n: Number(match[2]),
    channel: match[3] ?? "stable",
    k: match[4] === undefined ? 0 : Number(match[4]),
  };
}

export function displayVersion(version) {
  const text = String(version ?? "");
  return parseDateVersion(text) ? text.replace(/^(\d{8}\.\d+)\.0/, "$1") : text;
}

export function displayHeadings(text, version) {
  const escaped = String(version).replaceAll(".", "\\.");
  return String(text).replace(new RegExp(`^(##\\s+\\[)${escaped}\\]`, "gm"), `$1${displayVersion(version)}]`);
}

function parseAny(version) {
  const match = ANY_VERSION.exec(String(version ?? "").replace(/^v/, ""));
  if (!match) throw new Error(`not a release version: "${version}"`);
  return {
    parts: match.slice(1, 4).map(Number),
    channel: match[4] ?? "stable",
    k: match[5] === undefined ? 0 : Number(match[5]),
  };
}

export function compareVersions(a, b) {
  const pa = parseAny(a);
  const pb = parseAny(b);
  for (let i = 0; i < 3; i++) if (pa.parts[i] !== pb.parts[i]) return pa.parts[i] - pb.parts[i];
  if (pa.channel === "stable" || pb.channel === "stable") {
    return Number(pa.channel === "stable") - Number(pb.channel === "stable");
  }
  return pa.k - pb.k;
}

export function nextDayNumber(day, stable) {
  let n = 0;
  for (const version of stable) {
    const parsed = parseDateVersion(String(version).replace(/^v/, ""));
    if (parsed && parsed.channel === "stable" && parsed.day === day) n = Math.max(n, parsed.n + 1);
  }
  return n;
}

export function nextStableVersion(day, latestTag) {
  const next = `${day}.${nextDayNumber(day, [latestTag])}.0`;
  return assertReleaseVersion(next, latestTag);
}

export function manifestVersion(text) {
  const version = JSON.parse(String(text))["."];
  if (typeof version !== "string") throw new Error('the manifest has no version for "."');
  return version;
}

export function assertManifestVersion(text, expected) {
  const found = manifestVersion(text);
  if (found !== expected) {
    throw new Error(`the release pull request is ${found}, not the chosen version ${expected}`);
  }
  return found;
}

export function assertReleaseVersion(requested, latestTag) {
  const parsed = parseDateVersion(requested);
  if (!parsed || parsed.channel !== "stable") {
    throw new Error(`version must be YYYYMMDD.N.0, got "${requested}"`);
  }
  if (compareVersions(requested, latestTag) <= 0) {
    throw new Error(`version ${requested} is not newer than the latest stable release ${latestTag}`);
  }
  return requested;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const read = (flag) => {
    const at = args.indexOf(flag);
    return at === -1 ? undefined : args[at + 1];
  };
  try {
    if (args.includes("--display")) {
      console.log(displayVersion(read("--display") ?? ""));
    } else if (args.includes("--headings")) {
      process.stdout.write(displayHeadings(readFileSync(0, "utf8"), read("--headings") ?? ""));
    } else if (args.includes("--check-manifest")) {
      console.log(assertManifestVersion(readFileSync(0, "utf8"), read("--check-manifest") ?? ""));
    } else if (args.includes("--next")) {
      console.log(nextStableVersion(read("--day") ?? releaseDay(), read("--latest") ?? ""));
    } else {
      console.log(assertReleaseVersion(read("--version") ?? "", read("--latest") ?? ""));
    }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
