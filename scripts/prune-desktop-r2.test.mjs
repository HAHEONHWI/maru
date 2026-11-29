import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { parseArgs, referencedFolders, selectPrunable } from './prune-desktop-r2.mjs'

const script = fileURLToPath(new URL('./prune-desktop-r2.mjs', import.meta.url))
const skip = process.platform === 'win32' ? 'fake aws is a shell script' : false

const beta = (...ns) => ns.map((n) => `v0.3.0-beta.${n}`)

test('keeps the newest folders of each pre-release channel and never a stable one', () => {
  const folders = ['0', 'v0.2.0', 'v0.3.0', ...beta(1, 2, 3, 4, 5), 'v0.3.0-nightly.1', 'v0.3.0-nightly.2', 'beta', 'dev']
  const prunable = selectPrunable({ folders, referenced: new Set() })
  assert.deepEqual(prunable, beta(1, 2))
})

test('orders by version, not by name', () => {
  const folders = ['v0.2.9-beta.12', 'v0.3.0-beta.2', 'v0.3.0-beta.10', 'v0.10.0-beta.1', 'v0.3.0-beta.9']
  assert.deepEqual(selectPrunable({ folders, referenced: new Set(), keep: 2 }), ['v0.2.9-beta.12', 'v0.3.0-beta.2', 'v0.3.0-beta.9'])
})

test('never selects a folder a feed yml references', () => {
  const folders = beta(1, 2, 3, 4, 5)
  const referenced = new Set(['v0.3.0-beta.1'])
  assert.deepEqual(selectPrunable({ folders, referenced }), ['v0.3.0-beta.2'])
})

test('a channel limits the prune to that channel', () => {
  const folders = [...beta(1, 2, 3, 4), 'v0.3.0-nightly.1', 'v0.3.0-nightly.2', 'v0.3.0-nightly.3', 'v0.3.0-nightly.4']
  assert.deepEqual(selectPrunable({ folders, referenced: new Set(), channel: 'nightly' }), ['v0.3.0-nightly.1'])
})

test('keep must be at least 1', () => {
  assert.throws(() => selectPrunable({ folders: beta(1), referenced: new Set(), keep: 0 }), /keep/)
  assert.throws(() => selectPrunable({ folders: beta(1), referenced: new Set(), keep: Number.NaN }), /keep/)
})

test('feed ymls reference their version and every pre-release version they name', () => {
  const referenced = referencedFolders([
    { key: 'desktop/0/beta/beta-mac.yml', text: "version: 0.3.0-beta.4\nfiles:\n  - url: ../../v0.3.0-beta.3/Maru-0.3.0-beta.3-arm64-mac.zip\n" },
    { key: 'desktop/0/latest/latest-mac.yml', text: "version: '0.2.0'\npath: Maru-0.2.0-arm64-mac.zip\n" },
  ])
  assert.deepEqual([...referenced].sort(), ['v0.2.0', 'v0.3.0-beta.3', 'v0.3.0-beta.4'])
})

test('a feed yml without a version stops the prune', () => {
  assert.throws(() => referencedFolders([{ key: 'desktop/0/beta/beta-mac.yml', text: 'files: []\n' }]), /no version field/)
})

test('arguments default to a dry run that keeps 3', () => {
  assert.deepEqual(parseArgs([]), { apply: false, keep: 3, channel: undefined })
  assert.deepEqual(parseArgs(['--channel', 'beta', '--keep', '5', '--apply']), { apply: true, keep: 5, channel: 'beta' })
  assert.throws(() => parseArgs(['--force']), /unknown argument/)
  assert.throws(() => parseArgs(['--channel', '../x']), /invalid channel/)
})

function makeBox(objects) {
  const root = mkdtempSync(join(tmpdir(), 'prune-r2-test-'))
  const bin = join(root, 'bin')
  mkdirSync(bin)
  const bucket = join(root, 'bucket.json')
  const log = join(root, 'aws.log')
  writeFileSync(bucket, JSON.stringify(objects))
  writeFileSync(
    join(bin, 'aws'),
    `#!/bin/sh\nexec '${process.execPath}' '${join(root, 'fake-aws.mjs')}' "$@"\n`,
  )
  writeFileSync(
    join(root, 'fake-aws.mjs'),
    `import { appendFileSync, readFileSync } from 'node:fs'
const objects = JSON.parse(readFileSync(${JSON.stringify(bucket)}, 'utf8'))
const args = process.argv.slice(2)
appendFileSync(${JSON.stringify(log)}, args.join(' ') + '\\n')
const opt = (name) => args[args.indexOf(name) + 1]
if (args[0] === 's3api') {
  const prefix = opt('--prefix')
  const keys = Object.keys(objects).filter((k) => k.startsWith(prefix))
  if (args.includes('--delimiter')) {
    const nested = keys.map((k) => k.slice(prefix.length)).filter((rest) => rest.includes('/'))
    const prefixes = [...new Set(nested.map((rest) => prefix + rest.split('/')[0] + '/'))]
    process.stdout.write(JSON.stringify({ CommonPrefixes: prefixes.map((Prefix) => ({ Prefix })) }))
  } else {
    process.stdout.write(JSON.stringify({ Contents: keys.map((Key) => ({ Key })) }))
  }
} else if (args[0] === 's3' && args[1] === 'cp') {
  const key = args[2].replace(/^s3:\\/\\/[^/]+\\//, '')
  if (!(key in objects)) process.exit(1)
  process.stdout.write(objects[key])
}
`,
  )
  chmodSync(join(bin, 'aws'), 0o755)
  return { root, bin, log }
}

function run(box, args) {
  const result = spawnSync(process.execPath, [script, ...args], {
    encoding: 'utf8',
    env: {
      PATH: `${box.bin}:${process.env.PATH}`,
      R2_ACCOUNT_ID: 'test-account',
      R2_ACCESS_KEY_ID: 'test-key',
      R2_SECRET_ACCESS_KEY: 'test-secret',
    },
  })
  let calls = []
  try {
    calls = readFileSync(box.log, 'utf8').trim().split('\n').filter(Boolean)
  } catch {} // oxlint-disable-line no-empty
  return { ...result, calls, removes: calls.filter((line) => line.startsWith('s3 rm ')) }
}

const BUCKET = {
  'desktop/0/beta/beta-mac.yml': 'version: 0.3.0-beta.2\npath: Maru-0.3.0-beta.2-arm64-mac.zip\n',
  'desktop/0/beta/latest-mac.yml': 'version: 0.3.0-beta.2\npath: Maru-0.3.0-beta.2-arm64-mac.zip\n',
  'desktop/0/beta/Maru-0.3.0-beta.2-arm64-mac.zip': 'zip',
  'desktop/0/latest/latest-mac.yml': 'version: 0.2.0\npath: Maru-0.2.0-arm64-mac.zip\n',
  'desktop/v0.2.0/Maru-mac-arm64.dmg': 'dmg',
  'desktop/v0.1.0/Maru-mac-arm64.dmg': 'dmg',
  'desktop/v0.3.0-beta.1/Maru-mac-arm64.dmg': 'dmg',
  'desktop/v0.3.0-beta.2/Maru-mac-arm64.dmg': 'dmg',
  'desktop/v0.3.0-beta.3/Maru-mac-arm64.dmg': 'dmg',
  'desktop/v0.3.0-beta.4/Maru-mac-arm64.dmg': 'dmg',
  'desktop/v0.3.0-beta.5/Maru-mac-arm64.dmg': 'dmg',
  'desktop/v0.3.0-beta.6/Maru-mac-arm64.dmg': 'dmg',
}

test('the CLI is a dry run by default and deletes nothing', { skip }, () => {
  const box = makeBox(BUCKET)
  try {
    const r = run(box, ['--channel', 'beta'])
    assert.equal(r.status, 0, r.stderr)
    assert.deepEqual(r.removes, [])
    assert.match(r.stdout, /would delete s3:\/\/maru-releases\/desktop\/v0\.3\.0-beta\.1\//)
    assert.match(r.stdout, /would delete s3:\/\/maru-releases\/desktop\/v0\.3\.0-beta\.3\//)
    assert.doesNotMatch(r.stdout, /beta\.2\/|beta\.[456]\/|v0\.[12]\.0\//)
    assert.match(r.stdout, /dry run; pass --apply to delete/)
    assert.ok(r.calls.every((line) => line.endsWith('--endpoint-url https://test-account.r2.cloudflarestorage.com')), r.calls.join('\n'))
  } finally {
    rmSync(box.root, { recursive: true, force: true })
  }
})

test('--apply deletes only the old, unreferenced pre-release folders', { skip }, () => {
  const box = makeBox(BUCKET)
  try {
    const r = run(box, ['--channel', 'beta', '--apply'])
    assert.equal(r.status, 0, r.stderr)
    assert.deepEqual(
      r.removes.map((line) => line.split(' ')[2]),
      ['s3://maru-releases/desktop/v0.3.0-beta.1/', 's3://maru-releases/desktop/v0.3.0-beta.3/'],
    )
    assert.ok(r.removes.every((line) => line.includes(' --recursive ')))
  } finally {
    rmSync(box.root, { recursive: true, force: true })
  }
})

test('without any feed yml the CLI refuses to prune', { skip }, () => {
  const box = makeBox({ 'desktop/v0.3.0-beta.1/a': 'x', 'desktop/v0.3.0-beta.2/a': 'x', 'desktop/v0.3.0-beta.3/a': 'x', 'desktop/v0.3.0-beta.4/a': 'x' })
  try {
    const r = run(box, ['--apply'])
    assert.notEqual(r.status, 0)
    assert.match(r.stderr, /no feed yml/)
    assert.deepEqual(r.removes, [])
  } finally {
    rmSync(box.root, { recursive: true, force: true })
  }
})

test('the CLI needs the R2 credentials', { skip }, () => {
  const r = spawnSync(process.execPath, [script], { encoding: 'utf8', env: { PATH: process.env.PATH } })
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /R2_ACCOUNT_ID is required/)
})
