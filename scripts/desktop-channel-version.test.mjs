import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  channelBase,
  computeChannelVersion,
  fetchPublishedVersions,
  nextChannelVersion,
  nextMinorBase,
  nextPatchBase,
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

test('next patch base', () => {
  assert.equal(nextPatchBase('0.7.0'), '0.7.1')
  assert.throws(() => nextPatchBase('0.7'))
})

test('base stays at the package floor while nothing more stable shipped it', () => {
  assert.equal(channelBase({ floor: '0.7.0', promoted: [] }), '0.7.0')
  assert.equal(channelBase({ floor: '0.7.0', promoted: ['0.6.0', '0.6.0'] }), '0.7.0')
})

test('a beta or stable at the base moves the base to the next patch', () => {
  assert.equal(channelBase({ floor: '0.7.0', promoted: ['0.7.0-beta.1', '0.6.0'] }), '0.7.1')
  assert.equal(channelBase({ floor: '0.7.0', promoted: ['0.7.0'] }), '0.7.1')
  assert.equal(channelBase({ floor: '0.7.0', promoted: ['0.7.1-beta.2'] }), '0.7.2')
})

test('a package bump past the shipped base wins', () => {
  assert.equal(channelBase({ floor: '0.8.0', promoted: ['0.7.0-beta.1'] }), '0.8.0')
})

test('unrecognised promoted version fails', () => {
  assert.throws(() => channelBase({ floor: '0.7.0', promoted: ['garbage'] }))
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
  assert.throws(() => nextChannelVersion({ base: '0.7.0', channel: 'nightly', published: ['v0.7'] }))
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

function feedFetch(feeds) {
  const seen = []
  const impl = async (url) => {
    seen.push(url)
    const dir = url.split('/').at(-2)
    const version = feeds[dir]
    if (version === undefined) return { status: 404, text: async () => '' }
    return { status: 200, text: async () => `version: ${version}\n` }
  }
  return { impl, seen }
}

test('stable feed is read from desktop/latest', async () => {
  const { impl, seen } = feedFetch({ latest: '0.6.0' })
  assert.deepEqual(await fetchPublishedVersions('stable', impl), ['0.6.0', '0.6.0'])
  assert.ok(seen.every((url) => url.includes('/desktop/latest/')))
})

test('after 0.7.0-beta.1 the next nightly is 0.7.1-nightly.1', async () => {
  const { impl } = feedFetch({ latest: '0.6.0', beta: '0.7.0-beta.1', nightly: '0.7.0-nightly.30' })
  const r = await computeChannelVersion({ channel: 'nightly', packageVersion: '0.6.0', fetchImpl: impl })
  assert.equal(r.version, '0.7.1-nightly.1')
})

test('nightly keeps counting within the moved base', async () => {
  const { impl } = feedFetch({ latest: '0.6.0', beta: '0.7.0-beta.1', nightly: '0.7.1-nightly.4' })
  const r = await computeChannelVersion({ channel: 'nightly', packageVersion: '0.6.0', fetchImpl: impl })
  assert.equal(r.version, '0.7.1-nightly.5')
})

test('beta continues its own base until stable ships it', async () => {
  const before = feedFetch({ latest: '0.6.0', beta: '0.7.0-beta.1' })
  assert.equal(
    (await computeChannelVersion({ channel: 'beta', packageVersion: '0.6.0', fetchImpl: before.impl })).version,
    '0.7.0-beta.2',
  )
  // Stable 0.7.0 shipped but release-please has not bumped the package yet.
  const after = feedFetch({ latest: '0.7.0', beta: '0.7.0-beta.2' })
  assert.equal(
    (await computeChannelVersion({ channel: 'beta', packageVersion: '0.6.0', fetchImpl: after.impl })).version,
    '0.7.1-beta.1',
  )
})

test('unreachable more-stable feed fails the nightly version', async () => {
  const impl = async (url) => {
    if (url.includes('/desktop/beta/')) throw new TypeError('fetch failed')
    return { status: 404, text: async () => '' }
  }
  await assert.rejects(
    computeChannelVersion({ channel: 'nightly', packageVersion: '0.6.0', fetchImpl: impl }),
    /fetch failed/,
  )
})
