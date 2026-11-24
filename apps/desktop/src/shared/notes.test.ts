import { describe, expect, it } from 'vitest'
import { noteSaveLevel } from './notes'

const backup = { at: '2026-01-01T00:00:00.000Z', notesSeq: 4 }

describe('noteSaveLevel', () => {
  it('stays on this device while a push is still waiting', () => {
    expect(noteSaveLevel({ pending: 2, updateSeq: 4, backup })).toBe('device')
  })

  it('is on the server when nothing is waiting and no backup covers the note', () => {
    expect(noteSaveLevel({ pending: 0, updateSeq: 0, backup: { at: null, notesSeq: 0 } })).toBe(
      'server',
    )
    expect(noteSaveLevel({ pending: 0, updateSeq: 5, backup })).toBe('server')
  })

  it('is backed up only after a backup has passed the note', () => {
    expect(noteSaveLevel({ pending: 0, updateSeq: 4, backup })).toBe('backed-up')
  })
})
