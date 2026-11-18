#!/usr/bin/env node
/**
 * Print a prerelease desktop channel version: <next-minor>-<channel>.<run-number>.
 * Channel is nightly or beta (SemVer: beta < nightly < stable at the same base).
 * Reads apps/desktop/package.json. Run number from argv[3] or GITHUB_RUN_NUMBER.
 *
 * usage: desktop-channel-version.mjs <nightly|beta> <run-number>
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const CHANNELS = new Set(['nightly', 'beta'])

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'apps/desktop/package.json'), 'utf8'))
const channel = process.argv[2] ?? ''
const parts = String(pkg.version ?? '')
  .split('.')
  .map((part) => Number.parseInt(part, 10))
if (parts.length < 2 || parts.some((n) => !Number.isFinite(n))) {
  console.error(`invalid desktop package version: ${pkg.version}`)
  process.exit(1)
}
if (!CHANNELS.has(channel)) {
  console.error('usage: desktop-channel-version.mjs <nightly|beta> <run-number>')
  process.exit(1)
}
const [major, minor] = parts
const run = process.argv[3] ?? process.env.GITHUB_RUN_NUMBER ?? ''
if (!/^\d+$/.test(run)) {
  console.error('usage: desktop-channel-version.mjs <nightly|beta> <run-number>')
  process.exit(1)
}
process.stdout.write(`${major}.${minor + 1}.0-${channel}.${run}\n`)
