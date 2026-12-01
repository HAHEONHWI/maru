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

function makeBox({ install = true, llms = true, aws = '' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'publish-r2-test-'))
  const repo = join(root, 'repo')
  const bin = join(root, 'bin')
  const log = join(root, 'aws.log')
  const release = join(repo, 'apps/desktop/release')
  mkdirSync(release, { recursive: true })
  mkdirSync(join(repo, 'scripts'), { recursive: true })
  mkdirSync(bin)
  writeFileSync(
    join(release, 'latest-mac.yml'),
    'version: 1.2.3\nfiles:\n  - url: Maru-1.2.3-arm64-mac.zip\npath: Maru-1.2.3-arm64-mac.zip\n',
  )
  writeFileSync(join(release, 'Maru-1.2.3-arm64-mac.zip'), 'zip')
  writeFileSync(join(release, 'Maru-1.2.3-arm64-mac.zip.blockmap'), 'zipmap')
  writeFileSync(join(release, 'Maru-1.2.3-arm64.dmg'), 'dmg')
  writeFileSync(
    join(release, 'support.json'),
    JSON.stringify({ latest: '1.2.3', minSupported: '1.0.0', serverArchive: 'maru-server-1.2.3.tar.gz' }),
  )
  writeFileSync(join(release, 'maru-server-1.2.3.tar.gz'), 'server')
  if (install) writeFileSync(join(repo, 'scripts/install.sh'), '#!/bin/sh\necho test\n')
  if (llms) writeFileSync(join(repo, 'llms.txt'), '# Test\n')
  writeFileSync(
    join(bin, 'aws'),
    `#!/bin/sh\n${aws}\nprintf '%s\\n' "$*" >> '${log}'\n`,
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

const RELEASE = 's3://maru-releases/desktop/'
const under = (uploads, folder) =>
  uploads.map(dest).filter((t) => t.startsWith(`${RELEASE}${folder}/`)).map((t) => t.slice(`${RELEASE}${folder}/`.length))

test('a stable release stores each binary once, in its version folder', { skip }, () => {
  const box = makeBox()
  try {
    const r = run(box, ['v1.2.3', 'mac'], { FAKE_BEHIND: 'beta\n' })
    assert.equal(r.status, 0, r.stderr)
    assert.deepEqual(under(r.uploads, 'v1.2.3').sort(), [
      'Maru-1.2.3-arm64-mac.zip',
      'Maru-1.2.3-arm64-mac.zip.blockmap',
      'Maru-1.2.3-arm64.dmg',
      'latest-mac.yml',
      'maru-server-1.2.3.tar.gz',
      'support.json',
    ])
    assert.deepEqual(under(r.uploads, '0/latest'), ['maru-server-1.2.3.tar.gz', 'support.json', 'latest-mac.yml'])
    assert.deepEqual(under(r.uploads, '0/beta'), [
      'maru-server-1.2.3.tar.gz',
      'support.json',
      'beta-mac.yml',
      'latest-mac.yml',
    ])
    const zips = r.uploads.map(dest).filter((t) => t.endsWith('.zip'))
    assert.deepEqual(zips, [`${RELEASE}v1.2.3/Maru-1.2.3-arm64-mac.zip`])
    const dmgs = r.uploads.map(dest).filter((t) => t.includes('.dmg'))
    assert.deepEqual(dmgs, [`${RELEASE}v1.2.3/Maru-1.2.3-arm64.dmg`])
    const fed = readFileSync(join(box.repo, 'apps/desktop/release/feed/latest-mac.yml'), 'utf8')
    assert.doesNotMatch(fed, /\.dmg/)
  } finally {
    rmSync(box.root, { recursive: true, force: true })
  }
})

test('feed ymls in channel folders point at the version folder and go up last', { skip }, () => {
  const box = makeBox()
  try {
    const r = run(box, ['v1.2.3', 'mac'], { FAKE_BEHIND: 'beta\n' })
    assert.equal(r.status, 0, r.stderr)
    const feedYmls = r.uploads.filter((line) => /desktop\/0\/\S+\.yml /.test(line))
    assert.equal(feedYmls.length, 3)
    for (const line of feedYmls) {
      assert.match(line, /^s3 cp apps\/desktop\/release\/feed\/latest-mac\.yml /)
      assert.ok(line.includes('--cache-control no-cache'), line)
    }
    const fed = readFileSync(join(box.repo, 'apps/desktop/release/feed/latest-mac.yml'), 'utf8')
    assert.match(fed, /^ {2}- url: \.\.\/\.\.\/v1\.2\.3\/Maru-1\.2\.3-arm64-mac\.zip$/m)
    assert.match(fed, /^path: \.\.\/\.\.\/v1\.2\.3\/Maru-1\.2\.3-arm64-mac\.zip$/m)
    const versionYml = r.uploads.find((line) => dest(line) === `${RELEASE}v1.2.3/latest-mac.yml`)
    assert.match(versionYml, /^s3 cp apps\/desktop\/release\/latest-mac\.yml /)
    const lastVersionUpload = r.uploads.findLastIndex((line) => dest(line).startsWith(`${RELEASE}v1.2.3/`))
    const firstFeedYml = r.uploads.indexOf(feedYmls[0])
    assert.ok(lastVersionUpload < firstFeedYml, r.uploads.join('\n'))
  } finally {
    rmSync(box.root, { recursive: true, force: true })
  }
})

test('a beta build publishes both feed ymls to the beta folder and binaries to its version folder', { skip }, () => {
  const box = makeBox()
  const release = join(box.repo, 'apps/desktop/release')
  writeFileSync(join(release, 'beta-mac.yml'), readFileSync(join(release, 'latest-mac.yml')))
  writeFileSync(join(release, 'Maru-1.2.3-arm64.dmg.blockmap'), 'dmgmap')
  try {
    const r = run(box, ['v1.3.0-beta.1', 'mac', 'beta'])
    assert.equal(r.status, 0, r.stderr)
    assert.deepEqual(under(r.uploads, '0/beta'), [
      'maru-server-1.2.3.tar.gz',
      'support.json',
      'latest-mac.yml',
      'beta-mac.yml',
    ])
    assert.deepEqual(under(r.uploads, '0/latest'), [])
    assert.ok(under(r.uploads, 'v1.3.0-beta.1').includes('Maru-1.2.3-arm64-mac.zip.blockmap'))
    const dmgs = r.uploads.map(dest).filter((t) => t.includes('.dmg'))
    assert.deepEqual(dmgs, [`${RELEASE}v1.3.0-beta.1/Maru-1.2.3-arm64.dmg`])
    const fed = readFileSync(join(release, 'feed/beta-mac.yml'), 'utf8')
    assert.match(fed, /^path: \.\.\/\.\.\/v1\.3\.0-beta\.1\/Maru-1\.2\.3-arm64-mac\.zip$/m)
  } finally {
    rmSync(box.root, { recursive: true, force: true })
  }
})

test('a feed that names a file that was not built stops before any upload', { skip }, () => {
  const box = makeBox()
  rmSync(join(box.repo, 'apps/desktop/release/Maru-1.2.3-arm64-mac.zip'))
  try {
    const r = run(box, ['v1.3.0-beta.1', 'mac', 'beta'])
    assert.notEqual(r.status, 0)
    assert.match(r.stderr, /names Maru-1\.2\.3-arm64-mac\.zip, which was not built/)
    assert.deepEqual(r.uploads, [])
  } finally {
    rmSync(box.root, { recursive: true, force: true })
  }
})

for (const [label, setup] of [
  ['no DMG', (release) => rmSync(join(release, 'Maru-1.2.3-arm64.dmg'))],
  ['two DMGs', (release) => writeFileSync(join(release, 'Maru-1.2.2-arm64.dmg'), 'dmg')],
]) {
  test(`a build with ${label} stops before any upload`, { skip }, () => {
    const box = makeBox()
    setup(join(box.repo, 'apps/desktop/release'))
    try {
      const r = run(box, ['v1.3.0-beta.1', 'mac', 'beta'])
      assert.notEqual(r.status, 0)
      assert.match(r.stderr, /expected exactly one DMG/)
      assert.deepEqual(r.uploads, [])
    } finally {
      rmSync(box.root, { recursive: true, force: true })
    }
  })
}

test('the publish logs the objects and bytes it uploaded', { skip }, () => {
  const box = makeBox()
  try {
    const r = run(box, ['v1.3.0-beta.1', 'mac', 'beta'])
    assert.equal(r.status, 0, r.stderr)
    const expected = r.uploads.reduce((sum, line) => sum + statSync(join(box.repo, line.split(' ')[2])).size, 0)
    assert.ok(expected > 0)
    assert.match(r.stdout, new RegExp(`uploaded ${r.uploads.length} objects, ${expected} bytes\\n$`))
  } finally {
    rmSync(box.root, { recursive: true, force: true })
  }
})

test('the version folder files upload at the same time', { skip }, () => {
  const box = makeBox({
    aws: [
      'marks="$(dirname "$0")"',
      'case "$3" in *.dmg) : >"$marks/dmg-started" ;; esac',
      'case "$4" in',
      '  */desktop/v*/*.zip)',
      '    n=0',
      '    while [ ! -f "$marks/dmg-started" ]; do',
      '      n=$((n + 1))',
      '      [ "$n" -gt 50 ] && exit 1',
      '      sleep 0.1',
      '    done',
      '    ;;',
      'esac',
    ].join('\n'),
  })
  try {
    const r = run(box, ['v1.3.0-beta.1', 'mac', 'beta'])
    assert.equal(r.status, 0, r.stderr)
    assert.ok(under(r.uploads, 'v1.3.0-beta.1').includes('Maru-1.2.3-arm64-mac.zip'), r.uploads.join('\n'))
  } finally {
    rmSync(box.root, { recursive: true, force: true })
  }
})

test('a failed version folder upload leaves the feed alone', { skip }, () => {
  const box = makeBox({ aws: 'case "$3" in *.dmg) exit 1 ;; esac' })
  try {
    const r = run(box, ['v1.3.0-beta.1', 'mac', 'beta'])
    assert.notEqual(r.status, 0)
    assert.match(r.stderr, /failed; the feed was not changed/)
    assert.deepEqual(under(r.uploads, '0/beta'), [])
  } finally {
    rmSync(box.root, { recursive: true, force: true })
  }
})
