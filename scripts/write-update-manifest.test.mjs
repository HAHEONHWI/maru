import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildSupportManifest,
  floorFromReleaseBody,
  manifestText,
  stripTag,
} from './write-update-manifest.mjs'

test('a release body line replaces the floor and leaves the text', () => {
  const body = 'Fixes the installer.\nminSupported: 0.1.1\n'
  assert.equal(floorFromReleaseBody(body), '0.1.1')
  assert.equal(manifestText(body), 'Fixes the installer.')
  assert.deepEqual(buildSupportManifest({ latest: 'v0.1.2', floor: '0.1.0', body }), {
    latest: '0.1.2',
    minSupported: '0.1.1',
    notes: 'Fixes the installer.',
  })
})

test('without that line the saved floor stays', () => {
  assert.equal(floorFromReleaseBody('hello'), null)
  assert.equal(stripTag('0.1.2'), '0.1.2')
  assert.deepEqual(buildSupportManifest({ latest: '0.1.2', floor: '0.1.0', body: 'hello' }), {
    latest: '0.1.2',
    minSupported: '0.1.0',
    notes: 'hello',
  })
})

test('a prerelease floor line is kept', () => {
  assert.equal(floorFromReleaseBody('minSupported: 0.2.0-beta.1\n'), '0.2.0-beta.1')
})

test('a Beta manifest names the commit the server is built from', () => {
  const commit = 'a'.repeat(40)
  assert.deepEqual(buildSupportManifest({ latest: '0.1.0-beta.5', floor: '0.1.0', body: '', commit }), {
    latest: '0.1.0-beta.5',
    minSupported: '0.1.0',
    notes: '',
    commit,
  })
})
