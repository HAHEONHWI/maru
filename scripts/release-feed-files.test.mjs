import assert from 'node:assert/strict'
import test from 'node:test'
import { filesNamedByFeed } from './release-feed-files.mjs'

const BETA_YML = `version: 0.2.0-beta.3
files:
  - url: Maru-0.2.0-beta.3-arm64-mac.zip
    sha512: abc
    size: 10
  - url: Maru-0.2.0-beta.3-arm64.dmg
    sha512: def
    size: 11
path: Maru-0.2.0-beta.3-arm64-mac.zip
sha512: abc
releaseDate: '2026-11-25T04:45:01.309Z'
`

test('a beta feed names the zip and the versioned dmg once', () => {
  assert.deepEqual(filesNamedByFeed(BETA_YML), [
    'Maru-0.2.0-beta.3-arm64-mac.zip',
    'Maru-0.2.0-beta.3-arm64.dmg',
  ])
})

test('quoted names and a distinct path are kept', () => {
  const yml = "files:\n  - url: 'Maru-0.1.0-arm64-mac.zip'\npath: \"Maru-0.1.0-arm64.dmg\"\n"
  assert.deepEqual(filesNamedByFeed(yml), ['Maru-0.1.0-arm64-mac.zip', 'Maru-0.1.0-arm64.dmg'])
})

test('a feed that names nothing fails', () => {
  assert.throws(() => filesNamedByFeed('version: 0.1.0\n'), /names no files/)
})

test('a feed cannot name a file outside the release directory', () => {
  assert.throws(() => filesNamedByFeed('path: ../Maru.dmg\n'), /not a release-directory file name/)
  assert.throws(() => filesNamedByFeed('path: ..\n'), /not a release-directory file name/)
  assert.throws(
    () => filesNamedByFeed('  - url: https://example.com/Maru.zip\n'),
    /not a release-directory file name/,
  )
})
