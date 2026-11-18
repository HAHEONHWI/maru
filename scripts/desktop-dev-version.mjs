#!/usr/bin/env node
/**
 * Compatibility wrapper: prints the Nightly channel version
 * (`<next-minor>-nightly.<run-number>`). Prefer desktop-channel-version.mjs.
 */
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const run = process.argv[2] ?? process.env.GITHUB_RUN_NUMBER ?? ''
const result = spawnSync(
  process.execPath,
  [join(here, 'desktop-channel-version.mjs'), 'nightly', run],
  { encoding: 'utf8' },
)
if (result.stdout) process.stdout.write(result.stdout)
if (result.stderr) process.stderr.write(result.stderr)
process.exit(result.status === null ? 1 : result.status)
