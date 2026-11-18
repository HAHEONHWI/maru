import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  fetchPublishedVersions,
  nextChannelVersion,
  nextMinorBase,
} from './desktop-channel-version.mjs'

test('cli rejects an unknown channel before any request', () => {
  const script = fileURLToPath(new URL('./desktop-channel-version.mjs', import.meta.url))
  const res = spawnSync(process.execPath, [script, 'canary'], { encoding: 'utf8' })
  assert.notEqual(res.status, 0)
  assert.match(res.stderr, /usage/)
})

test('next minor base', () => {
  assert.equal(nextMinorBase('0.6.0'), '0.7.0')
  assert.equal(nextMinorBase('1.9.3'), '1.10.0')
  assert.throws(() => nextMinorBase('oops'))
})

test('same base continues at published n + 1', () => {
  const published = ['0.7.0-nightly.28', '0.7.0-nightly.27']
  assert.equal(nextChannelVersion({ base: '0.7.0', channel: 'nightly', published }), '0.7.0-nightly.29')
})

test('new base restarts at 1', () => {
  const published = ['0.7.0-nightly.28']
  assert.equal(nextChannelVersion({ base: '0.8.0', channel: 'nightly', published }), '0.8.0-nightly.1')
})

test('nothing published starts at 1', () => {
  assert.equal(nextChannelVersion({ base: '0.7.0', channel: 'beta', published: [] }), '0.7.0-beta.1')
})

test('feed newer than base fails instead of going backwards', () => {
  assert.throws(() =>
    nextChannelVersion({ base: '0.7.0', channel: 'nightly', published: ['0.8.0-nightly.3'] }),
  )
})

test('unrecognised published version fails', () => {
  assert.throws(() => nextChannelVersion({ base: '0.7.0', channel: 'nightly', published: ['0.7.0'] }))
})

function fakeFetch(responses) {
  const seen = []
  const impl = async (url) => {
    seen.push(url)
    const r = responses[url.slice(url.lastIndexOf('/') + 1)]
    if (r instanceof Error) throw r
    return { status: r.status, text: async () => r.body ?? '' }
  }
  return { impl, seen }
}

test('reads both platform feeds of the channel', async () => {
  const { impl, seen } = fakeFetch({
    'latest-mac.yml': { status: 200, body: 'version: 0.7.0-nightly.28\nfiles: []\n' },
    'latest-linux.yml': { status: 200, body: "version: '0.7.0-nightly.29'\n" },
  })
  assert.deepEqual(await fetchPublishedVersions('nightly', impl), ['0.7.0-nightly.28', '0.7.0-nightly.29'])
  assert.ok(seen.every((url) => url.includes('/desktop/nightly/')))
})

test('clean 404 on every feed file means nothing published', async () => {
  const { impl } = fakeFetch({
    'latest-mac.yml': { status: 404, body: '<!doctype html>' },
    'latest-linux.yml': { status: 404 },
  })
  assert.deepEqual(await fetchPublishedVersions('beta', impl), [])
})

test('network error fails', async () => {
  const { impl } = fakeFetch({
    'latest-mac.yml': new TypeError('fetch failed'),
    'latest-linux.yml': { status: 404 },
  })
  await assert.rejects(fetchPublishedVersions('nightly', impl), /fetch failed/)
})

test('non-404 error status fails', async () => {
  const { impl } = fakeFetch({
    'latest-mac.yml': { status: 503 },
    'latest-linux.yml': { status: 404 },
  })
  await assert.rejects(fetchPublishedVersions('nightly', impl), /HTTP 503/)
})

test('feed without a version field fails', async () => {
  const { impl } = fakeFetch({
    'latest-mac.yml': { status: 200, body: 'files: []\n' },
    'latest-linux.yml': { status: 404 },
  })
  await assert.rejects(fetchPublishedVersions('nightly', impl), /no version field/)
})
