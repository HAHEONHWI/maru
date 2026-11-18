#!/usr/bin/env node
/**
 * Print a prerelease desktop channel version: <base>-<channel>.<n>.
 * Channel is nightly or beta (SemVer: beta < nightly < stable at the same base).
 *
 * Base: the next minor of apps/desktop/package.json, raised past every base
 * already shipped on a more stable channel (nightly looks at beta + stable,
 * beta looks at stable): such a base moves to its next patch. With package
 * 0.6.0 and 0.7.0-beta.1 on the Beta feed, Nightly builds 0.7.1-nightly.<n>.
 *
 * n counts builds of that base on that channel: the published feed's n + 1
 * when its base matches, else 1.
 *
 * usage: desktop-channel-version.mjs <nightly|beta>
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const CHANNELS = ['nightly', 'beta']
export const RELEASES_URL = 'https://releases.maru.chaeyn.com/desktop'
// Feed directory per channel. Stable lives under desktop/latest/.
const FEED_DIRS = { nightly: 'nightly', beta: 'beta', stable: 'latest' }
// Channels whose published bases a channel must move past.
export const MORE_STABLE = { nightly: ['beta', 'stable'], beta: ['stable'] }
// Each platform publishes its own feed file; a build that reached only one
// platform still used its n, so read both.
const FEED_FILES = ['latest-mac.yml', 'latest-linux.yml']

function parseBase(base) {
  const parts = String(base ?? '')
    .split('.')
    .map((part) => Number.parseInt(part, 10))
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    throw new Error(`invalid base version: ${base}`)
  }
  return parts
}

/** "0.6.0" -> "0.7.0" */
export function nextMinorBase(packageVersion) {
  const parts = String(packageVersion ?? '')
    .split('.')
    .map((part) => Number.parseInt(part, 10))
  if (parts.length < 2 || parts.some((n) => !Number.isFinite(n))) {
    throw new Error(`invalid desktop package version: ${packageVersion}`)
  }
  const [major, minor] = parts
  return `${major}.${minor + 1}.0`
}

/** "0.7.0" -> "0.7.1" */
export function nextPatchBase(base) {
  const [major, minor, patch] = parseBase(base)
  return `${major}.${minor}.${patch + 1}`
}

/** "0.7.0-beta.1" -> { base: "0.7.0", channel: "beta", n: 1 }; "0.6.0" -> { base: "0.6.0" } */
function parseVersion(version) {
  const match = /^(\d+\.\d+\.\d+)(?:-([a-z]+)\.(\d+))?$/.exec(version)
  if (!match) return null
  if (match[2] === undefined) return { base: match[1], channel: 'stable', n: 0 }
  return { base: match[1], channel: match[2], n: Number(match[3]) }
}

function parseOrThrow(version) {
  const parsed = parseVersion(version)
  if (!parsed) throw new Error(`unrecognised published version: ${version}`)
  return parsed
}

function compareBase(a, b) {
  const pa = parseBase(a)
  const pb = parseBase(b)
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i]
  return 0
}

/**
 * Base for the next build: the package floor, or the next patch of the newest
 * base on a more stable channel when that is higher.
 * @param {{ floor: string, promoted: string[] }} input
 *   promoted: versions on the more stable channels' feeds.
 */
export function channelBase({ floor, promoted }) {
  let base = floor
  for (const version of promoted) {
    const next = nextPatchBase(parseOrThrow(version).base)
    if (compareBase(next, base) > 0) base = next
  }
  return base
}

/**
 * @param {{ base: string, channel: string, published: string[] }} input
 *   published: versions currently on the channel feed (empty when none).
 */
export function nextChannelVersion({ base, channel, published }) {
  let n = 0
  for (const version of published) {
    const parsed = parseOrThrow(version)
    const order = compareBase(parsed.base, base)
    if (order > 0) {
      throw new Error(`feed already has ${version}, newer than base ${base}`)
    }
    if (order === 0 && parsed.channel === channel) n = Math.max(n, parsed.n)
  }
  return `${base}-${channel}.${n + 1}`
}

/** Versions on a channel feed. A clean 404 means nothing published; anything else that is not 200 throws. */
export async function fetchPublishedVersions(channel, fetchImpl = fetch) {
  const dir = FEED_DIRS[channel]
  if (!dir) throw new Error(`unknown channel: ${channel}`)
  const versions = []
  for (const file of FEED_FILES) {
    const url = `${RELEASES_URL}/${dir}/${file}`
    const res = await fetchImpl(url, { cache: 'no-store' })
    if (res.status === 404) continue
    if (res.status !== 200) throw new Error(`GET ${url}: HTTP ${res.status}`)
    const match = /^version:\s*['"]?([^'"\s]+)/m.exec(await res.text())
    if (!match) throw new Error(`GET ${url}: no version field`)
    versions.push(match[1])
  }
  return versions
}

/** Fetch the feeds and compute the next version for a channel. */
export async function computeChannelVersion({ channel, packageVersion, fetchImpl = fetch }) {
  const floor = nextMinorBase(packageVersion)
  const promoted = []
  for (const other of MORE_STABLE[channel]) {
    promoted.push(...(await fetchPublishedVersions(other, fetchImpl)))
  }
  const base = channelBase({ floor, promoted })
  const published = await fetchPublishedVersions(channel, fetchImpl)
  return { floor, promoted, base, published, version: nextChannelVersion({ base, channel, published }) }
}

async function main() {
  const channel = process.argv[2] ?? ''
  if (!CHANNELS.includes(channel)) {
    throw new Error('usage: desktop-channel-version.mjs <nightly|beta>')
  }
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  const pkg = JSON.parse(readFileSync(join(root, 'apps/desktop/package.json'), 'utf8'))
  const r = await computeChannelVersion({ channel, packageVersion: pkg.version })
  // Explanation on stderr; stdout stays the bare version the workflows read.
  console.error(
    `package ${pkg.version} -> floor ${r.floor}; ${MORE_STABLE[channel].join('+')} feeds [${r.promoted.join(', ')}] -> base ${r.base}; ${channel} feed [${r.published.join(', ')}]`,
  )
  process.stdout.write(`${r.version}\n`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
