#!/usr/bin/env node
/**
 * Print the development channel version: <next-minor>-dev.<run-number>.
 * Reads apps/desktop/package.json. Run number from argv[2] or GITHUB_RUN_NUMBER.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'apps/desktop/package.json'), 'utf8'))
const parts = String(pkg.version ?? '')
  .split('.')
  .map((part) => Number.parseInt(part, 10))
if (parts.length < 2 || parts.some((n) => !Number.isFinite(n))) {
  console.error(`invalid desktop package version: ${pkg.version}`)
  process.exit(1)
}
const [major, minor] = parts
const run = process.argv[2] ?? process.env.GITHUB_RUN_NUMBER ?? ''
if (!/^\d+$/.test(run)) {
  console.error('usage: desktop-dev-version.mjs <run-number>')
  process.exit(1)
}
process.stdout.write(`${major}.${minor + 1}.0-dev.${run}\n`)
