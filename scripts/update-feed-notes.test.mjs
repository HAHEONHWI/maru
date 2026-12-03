import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withNotes } from './update-feed-notes.mjs'

test('sets the notes only on a manifest for that version', () => {
  const manifest = { latest: '9.9.9', minSupported: '0.1.0', notes: '', commit: 'a' }
  const body = "## What's new\n\n- One.\n\n## [9.9.9](https://example.com)\n\n* detail"
  assert.deepEqual(withNotes(manifest, 'v9.9.9', body), { ...manifest, notes: "## What's new\n\n- One." })
  assert.equal(withNotes({ ...manifest, latest: '9.9.10' }, 'v9.9.9', body), null)
})
