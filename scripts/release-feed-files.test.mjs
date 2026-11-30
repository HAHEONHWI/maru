import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { filesNamedByFeed, pointFeedAtVersion } from './release-feed-files.mjs'

const script = fileURLToPath(new URL('./release-feed-files.mjs', import.meta.url))

const BETA_YML = `version: 0.2.0-beta.3
files:
  - url: Maru-0.2.0-beta.3-arm64-mac.zip
    sha512: abc
    size: 10
path: Maru-0.2.0-beta.3-arm64-mac.zip
sha512: abc
releaseDate: '2026-11-25T04:45:01.309Z'
`

test('a feed names the zip once', () => {
  assert.deepEqual(filesNamedByFeed(BETA_YML), ['Maru-0.2.0-beta.3-arm64-mac.zip'])
})

test('quoted names and a distinct path are kept', () => {
  const yml = "files:\n  - url: 'Maru-0.1.0-arm64-mac.zip'\npath: \"Maru-0.1.0-arm64.dmg\"\n"
  assert.deepEqual(filesNamedByFeed(yml), ['Maru-0.1.0-arm64-mac.zip', 'Maru-0.1.0-arm64.dmg'])
})

test('a feed that names nothing fails', () => {
  assert.throws(() => filesNamedByFeed('version: 0.1.0\n'), /names no files/)
})

test('a feed names files in a version folder by their file name', () => {
  const yml = 'files:\n  - url: ../../v0.2.0-beta.3/Maru-0.2.0-beta.3-arm64-mac.zip\npath: ../../v0.2.0-beta.3/Maru-0.2.0-beta.3-arm64-mac.zip\n'
  assert.deepEqual(filesNamedByFeed(yml), ['Maru-0.2.0-beta.3-arm64-mac.zip'])
})

test('a feed cannot name a file outside the release folders', () => {
  assert.throws(() => filesNamedByFeed('path: ../Maru.dmg\n'), /not a release file name/)
  assert.throws(() => filesNamedByFeed('path: ..\n'), /not a release file name/)
  assert.throws(() => filesNamedByFeed('path: ../../0/latest/Maru.zip\n'), /not a release file name/)
  assert.throws(() => filesNamedByFeed('path: ../../v1.2.3/../x.zip\n'), /not a release file name/)
  assert.throws(() => filesNamedByFeed('path: ../../../v1.2.3/x.zip\n'), /not a release file name/)
  assert.throws(
    () => filesNamedByFeed('  - url: https://example.com/Maru.zip\n'),
    /not a release file name/,
  )
})

test('a feed copy for a channel folder points every file at the version folder', () => {
  const pointed = pointFeedAtVersion(BETA_YML, 'v0.2.0-beta.3')
  assert.equal(
    pointed,
    BETA_YML.replaceAll(': Maru-0.2.0-beta.3-arm64-mac.zip', ': ../../v0.2.0-beta.3/Maru-0.2.0-beta.3-arm64-mac.zip'),
  )
  assert.equal(pointFeedAtVersion(pointed, 'v0.2.0-beta.3'), pointed)
  assert.deepEqual(filesNamedByFeed(pointed), ['Maru-0.2.0-beta.3-arm64-mac.zip'])
})

test('a pointed feed resolves from the channel folder to the version folder', () => {
  const pointed = pointFeedAtVersion(BETA_YML, 'v0.2.0-beta.3')
  const path = /^path: (.+)$/m.exec(pointed)[1]
  assert.equal(
    new URL(path, 'https://releases.example.com/desktop/0/beta/').href,
    'https://releases.example.com/desktop/v0.2.0-beta.3/Maru-0.2.0-beta.3-arm64-mac.zip',
  )
})

test('pointing refuses a bad tag or a file of another version folder', () => {
  assert.throws(() => pointFeedAtVersion(BETA_YML, '0.2.0'), /not a release tag/)
  assert.throws(() => pointFeedAtVersion(BETA_YML, 'v0.2.0/..'), /not a release tag/)
  const other = 'path: ../../v0.1.0/Maru-0.1.0-arm64-mac.zip\n'
  assert.throws(() => pointFeedAtVersion(other, 'v0.2.0'), /is not in v0\.2\.0/)
})

test('the command prints names, or the pointed feed when given a tag', () => {
  const dir = mkdtempSync(join(tmpdir(), 'feed-files-test-'))
  try {
    const yml = join(dir, 'beta-mac.yml')
    writeFileSync(yml, BETA_YML)
    const names = spawnSync(process.execPath, [script, yml], { encoding: 'utf8' })
    assert.equal(names.status, 0, names.stderr)
    assert.equal(names.stdout, 'Maru-0.2.0-beta.3-arm64-mac.zip\n')
    const pointed = spawnSync(process.execPath, [script, yml, 'v0.2.0-beta.3'], { encoding: 'utf8' })
    assert.equal(pointed.status, 0, pointed.stderr)
    assert.equal(pointed.stdout, pointFeedAtVersion(BETA_YML, 'v0.2.0-beta.3'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
