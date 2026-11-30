import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./publish-desktop-r2.sh', import.meta.url))
const skip = process.platform === 'win32' ? 'bash script' : false

const TEXT = 'text/plain; charset=utf-8'

function makeBox({ install = true, llms = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'publish-r2-test-'))
  const repo = join(root, 'repo')
  const bin = join(root, 'bin')
  const log = join(root, 'aws.log')
  const release = join(repo, 'apps/desktop/release')
  mkdirSync(join(release, 'stable'), { recursive: true })
  mkdirSync(join(repo, 'scripts'), { recursive: true })
  mkdirSync(bin)
  writeFileSync(
    join(release, 'latest-mac.yml'),
    'version: 1.2.3\nfiles:\n  - url: Maru-1.2.3-arm64-mac.zip\npath: Maru-1.2.3-arm64-mac.zip\n',
  )
  writeFileSync(join(release, 'Maru-1.2.3-arm64-mac.zip'), 'zip')
  writeFileSync(join(release, 'stable/Maru-mac-arm64.dmg'), 'dmg')
  writeFileSync(join(release, 'stable/Maru-mac-arm64.dmg.sha256'), 'sha')
  if (install) writeFileSync(join(repo, 'scripts/install.sh'), '#!/bin/sh\necho test\n')
  if (llms) writeFileSync(join(repo, 'llms.txt'), '# Test\n')
  writeFileSync(
    join(bin, 'aws'),
    `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\n`,
  )
  writeFileSync(
    join(bin, 'node'),
    `#!/bin/sh\ncase "$1" in\n  */desktop-channel-version.mjs) printf '%s' "\${FAKE_BEHIND:-}"; exit 0 ;;\nesac\nexec '${process.execPath}' "$@"\n`,
  )
  chmodSync(join(bin, 'aws'), 0o755)
  chmodSync(join(bin, 'node'), 0o755)
  return { root, repo, bin, log }
}

function run(box, args, env = {}) {
  const result = spawnSync('bash', [script, ...args], {
    cwd: box.repo,
    encoding: 'utf8',
    env: {
      PATH: `${box.bin}:${process.env.PATH}`,
      HOME: box.root,
      R2_ACCOUNT_ID: 'test-account',
      R2_ACCESS_KEY_ID: 'test-key',
      R2_SECRET_ACCESS_KEY: 'test-secret',
      ...env,
    },
  })
  let uploads = []
  try {
    uploads = readFileSync(box.log, 'utf8').trim().split('\n').filter(Boolean)
  } catch {} // oxlint-disable-line no-empty
  return { ...result, uploads }
}

const dest = (line) => line.split(' ')[3]
const rootUploads = (uploads) => uploads.filter((line) => /^s3 cp \S+ s3:\/\/maru-releases\/[^/ ]+ /.test(line))

test('a stable release publishes install.sh and llms.txt to the bucket root, last', { skip }, () => {
  const box = makeBox()
  try {
    const r = run(box, ['v1.2.3', 'mac'], { FAKE_BEHIND: 'beta\n' })
    assert.equal(r.status, 0, r.stderr)
    const root = rootUploads(r.uploads)
    assert.deepEqual(root.map(dest), ['s3://maru-releases/install.sh', 's3://maru-releases/llms.txt'])
    assert.match(root[0], /^s3 cp scripts\/install\.sh /)
    assert.match(root[1], /^s3 cp llms\.txt /)
    for (const line of root) {
      assert.ok(line.includes(`--content-type ${TEXT}`), line)
      assert.ok(line.includes('--cache-control public, max-age=300'), line)
      assert.ok(line.includes('--endpoint-url https://test-account.r2.cloudflarestorage.com'), line)
    }
    assert.deepEqual(r.uploads.slice(-2), root)
    assert.ok(r.uploads.some((line) => dest(line) === 's3://maru-releases/desktop/0/latest/latest-mac.yml'))
    assert.ok(r.uploads.some((line) => dest(line) === 's3://maru-releases/desktop/0/beta/beta-mac.yml'))
    assert.match(r.stdout, /published scripts\/install\.sh llms\.txt to s3:\/\/maru-releases\//)
  } finally {
    rmSync(box.root, { recursive: true, force: true })
  }
})

test('R2_BUCKET also moves the root files', { skip }, () => {
  const box = makeBox()
  try {
    const r = run(box, ['1.2.3', 'mac', 'latest'], { R2_BUCKET: 'test-bucket' })
    assert.equal(r.status, 0, r.stderr)
    assert.deepEqual(
      r.uploads.slice(-2).map(dest),
      ['s3://test-bucket/install.sh', 's3://test-bucket/llms.txt'],
    )
  } finally {
    rmSync(box.root, { recursive: true, force: true })
  }
})

for (const channel of ['beta']) {
  test(`a ${channel} build does not touch install.sh or llms.txt`, { skip }, () => {
    const box = makeBox()
    try {
      const r = run(box, ['v1.3.0-beta.1', 'mac', channel])
      assert.equal(r.status, 0, r.stderr)
      assert.ok(r.uploads.length > 0)
      assert.deepEqual(rootUploads(r.uploads), [])
      assert.ok(!r.uploads.some((line) => /install\.sh|llms\.txt/.test(line)), r.uploads.join('\n'))
    } finally {
      rmSync(box.root, { recursive: true, force: true })
    }
  })

  test(`a ${channel} build does not need install.sh or llms.txt`, { skip }, () => {
    const box = makeBox({ install: false, llms: false })
    try {
      const r = run(box, ['v1.3.0-beta.1', 'mac', channel])
      assert.equal(r.status, 0, r.stderr)
    } finally {
      rmSync(box.root, { recursive: true, force: true })
    }
  })
}

for (const missing of ['install', 'llms']) {
  test(`a stable release without ${missing} stops before any upload`, { skip }, () => {
    const box = makeBox({ [missing]: false })
    try {
      const r = run(box, ['v1.2.3', 'mac'])
      assert.notEqual(r.status, 0)
      assert.match(r.stderr, /stable release needs/)
      assert.deepEqual(r.uploads, [])
    } finally {
      rmSync(box.root, { recursive: true, force: true })
    }
  })
}

test('the zip blockmap is uploaded and the DMG blockmap is not', { skip }, () => {
  const box = makeBox()
  const release = join(box.repo, 'apps/desktop/release')
  writeFileSync(join(release, 'Maru-1.2.3-arm64-mac.zip.blockmap'), 'zipmap')
  writeFileSync(join(release, 'Maru-1.2.3-arm64.dmg.blockmap'), 'dmgmap')
  try {
    const r = run(box, ['v1.3.0-beta.1', 'mac', 'beta'])
    assert.equal(r.status, 0, r.stderr)
    const targets = r.uploads.map(dest)
    assert.ok(targets.includes('s3://maru-releases/desktop/v1.3.0-beta.1/Maru-1.2.3-arm64-mac.zip.blockmap'), targets.join('\n'))
    assert.ok(targets.includes('s3://maru-releases/desktop/0/beta/Maru-1.2.3-arm64-mac.zip.blockmap'), targets.join('\n'))
    assert.ok(!targets.some((t) => t.endsWith('.dmg.blockmap')), targets.join('\n'))
  } finally {
    rmSync(box.root, { recursive: true, force: true })
  }
})

test('the publish logs the objects and bytes it uploaded', { skip }, () => {
  const box = makeBox()
  try {
    const r = run(box, ['v1.3.0-beta.1', 'mac', 'beta'])
    assert.equal(r.status, 0, r.stderr)
    const local = r.uploads.filter((line) => !line.split(' ')[2].startsWith('s3://'))
    const expected = local.reduce((sum, line) => sum + statSync(join(box.repo, line.split(' ')[2])).size, 0)
    assert.ok(expected > 0)
    const copied = r.uploads.length - local.length
    assert.match(r.stdout, new RegExp(`uploaded ${local.length} objects, ${expected} bytes, copied ${copied} objects in R2, \\d+ s\\n$`))
  } finally {
    rmSync(box.root, { recursive: true, force: true })
  }
})

test('each distinct file is uploaded once and later copies are made in R2', { skip }, () => {
  const box = makeBox()
  const release = join(box.repo, 'apps/desktop/release')
  writeFileSync(
    join(release, 'latest-mac.yml'),
    'version: 1.3.0-beta.1\nfiles:\n  - url: Maru-1.3.0-beta.1-arm64-mac.zip\n  - url: Maru-1.3.0-beta.1-arm64.dmg\npath: Maru-1.3.0-beta.1-arm64-mac.zip\n',
  )
  writeFileSync(join(release, 'Maru-1.3.0-beta.1-arm64-mac.zip'), 'zip')
  writeFileSync(join(release, 'Maru-1.3.0-beta.1-arm64.dmg'), 'dmg')
  try {
    const r = run(box, ['v1.3.0-beta.1', 'mac', 'beta'])
    assert.equal(r.status, 0, r.stderr)
    const sources = r.uploads.map((line) => line.split(' ')[2]).filter((src) => !src.startsWith('s3://'))
    assert.equal(new Set(sources).size, sources.length, sources.join('\n'))
    assert.ok(!sources.includes('apps/desktop/release/Maru-1.3.0-beta.1-arm64.dmg'), sources.join('\n'))
    const feedZip = r.uploads.find((line) => dest(line) === 's3://maru-releases/desktop/0/beta/Maru-1.3.0-beta.1-arm64-mac.zip')
    assert.match(feedZip, /^s3 cp s3:\/\/maru-releases\/desktop\/v1\.3\.0-beta\.1\/Maru-1\.3\.0-beta\.1-arm64-mac\.zip /)
    assert.ok(feedZip.includes('--cache-control no-cache'), feedZip)
    assert.ok(feedZip.includes('--metadata-directive REPLACE'), feedZip)
    const versionedDmg = r.uploads.find((line) => dest(line) === 's3://maru-releases/desktop/v1.3.0-beta.1/Maru-1.3.0-beta.1-arm64.dmg')
    assert.match(versionedDmg, /^s3 cp s3:\/\/maru-releases\/desktop\/v1\.3\.0-beta\.1\/Maru-mac-arm64\.dmg /)
  } finally {
    rmSync(box.root, { recursive: true, force: true })
  }
})
