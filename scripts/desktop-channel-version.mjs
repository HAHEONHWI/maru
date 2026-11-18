#!/usr/bin/env node
/**
 * Print a prerelease desktop channel version: <next-minor>-<channel>.<n>.
 * Channel is nightly or beta (SemVer: beta < nightly < stable at the same base).
 * Base comes from apps/desktop/package.json. n counts builds of that base on
 * that channel: the published feed's n + 1 when its base matches, else 1.
 *
 * usage: desktop-channel-version.mjs <nightly|beta>
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const CHANNELS = ['nightly', 'beta']
export const RELEASES_URL = 'https://releases.maru.chaeyn.com/desktop'
// Each platform publishes its own feed file; a build that reached only one
// platform still used its n, so read both.
const FEED_FILES = ['latest-mac.yml', 'latest-linux.yml']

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

function parsePrerelease(version) {
  const match = /^(\d+\.\d+\.\d+)-([a-z]+)\.(\d+)$/.exec(version)
  if (!match) return null
  return { base: match[1], channel: match[2], n: Number(match[3]) }
}

function compareBase(a, b) {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i]
  return 0
}

/**
 * @param {{ base: string, channel: string, published: string[] }} input
 *   published: versions currently on the channel feed (empty when none).
 */
export function nextChannelVersion({ base, channel, published }) {
  let n = 0
  for (const version of published) {
    const parsed = parsePrerelease(version)
    if (!parsed) throw new Error(`unrecognised published version: ${version}`)
    const order = compareBase(parsed.base, base)
    if (order > 0) {
      throw new Error(`feed already has ${version}, newer than base ${base}`)
    }
    if (order === 0 && parsed.channel === channel) n = Math.max(n, parsed.n)
  }
  return `${base}-${channel}.${n + 1}`
}

/** Versions on the channel feed. A clean 404 means nothing published; anything else that is not 200 throws. */
export async function fetchPublishedVersions(channel, fetchImpl = fetch) {
  const versions = []
  for (const file of FEED_FILES) {
    const url = `${RELEASES_URL}/${channel}/${file}`
    const res = await fetchImpl(url, { cache: 'no-store' })
    if (res.status === 404) continue
    if (res.status !== 200) throw new Error(`GET ${url}: HTTP ${res.status}`)
    const match = /^version:\s*['"]?([^'"\s]+)/m.exec(await res.text())
    if (!match) throw new Error(`GET ${url}: no version field`)
    versions.push(match[1])
  }
  return versions
}

async function main() {
  const channel = process.argv[2] ?? ''
  if (!CHANNELS.includes(channel)) {
    throw new Error('usage: desktop-channel-version.mjs <nightly|beta>')
  }
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  const pkg = JSON.parse(readFileSync(join(root, 'apps/desktop/package.json'), 'utf8'))
  const base = nextMinorBase(pkg.version)
  const published = await fetchPublishedVersions(channel)
  process.stdout.write(`${nextChannelVersion({ base, channel, published })}\n`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
