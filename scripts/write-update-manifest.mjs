#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const VERSION =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(beta|nightly|dev)\.(0|[1-9]\d*))?$/
const COMMIT = /^[0-9a-f]{40}$/
const FLOOR_LINE =
  /^minSupported:\s*((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:beta|nightly|dev)\.(?:0|[1-9]\d*))?)\s*$/m

export function stripTag(tag) {
  return String(tag).replace(/^v/, '')
}

export function floorFromReleaseBody(body) {
  const match = FLOOR_LINE.exec(String(body ?? ''))
  return match ? match[1] : null
}

export function manifestText(body) {
  return String(body ?? '')
    .replace(FLOOR_LINE, '')
    .trim()
}

/** `commit` is the source commit of the build, so `install.sh --server` can build the same server. */
export function buildSupportManifest({ latest, floor, body, commit }) {
  const override = floorFromReleaseBody(body)
  return {
    latest: stripTag(latest),
    minSupported: override ?? floor,
    notes: manifestText(body),
    ...(commit ? { commit } : {}),
  }
}

function assertVersion(value, label) {
  if (!VERSION.test(value)) throw new Error(`${label} is not a release version`)
}

export function readFloorFile(root) {
  const raw = JSON.parse(readFileSync(join(root, 'release-floor.json'), 'utf8'))
  if (typeof raw?.minSupported !== 'string') {
    throw new Error('release-floor.json needs minSupported')
  }
  assertVersion(raw.minSupported, 'release-floor.json minSupported')
  return raw.minSupported
}

function parseCli(argv) {
  let version = ''
  let out = ''
  let body = process.env.RELEASE_BODY ?? ''
  let commit = ''
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--version') version = argv[(i += 1)] ?? ''
    else if (arg === '--out') out = argv[(i += 1)] ?? ''
    else if (arg === '--body') body = argv[(i += 1)] ?? ''
    else if (arg === '--commit') commit = argv[(i += 1)] ?? ''
    else throw new Error(`unknown argument ${arg}`)
  }
  if (!version || !out) {
    throw new Error('usage: write-update-manifest.mjs --version <version> --out <file> [--commit <sha>]')
  }
  if (commit && !COMMIT.test(commit)) throw new Error(`--commit is not a commit hash: ${commit}`)
  return { version, out, body, commit }
}

function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  const cli = parseCli(process.argv.slice(2))
  const manifest = buildSupportManifest({
    latest: cli.version,
    floor: readFloorFile(root),
    body: cli.body,
    commit: cli.commit,
  })
  assertVersion(manifest.latest, 'latest')
  assertVersion(manifest.minSupported, 'minSupported')
  writeFileSync(cli.out, `${JSON.stringify(manifest, null, 2)}\n`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  }
}
