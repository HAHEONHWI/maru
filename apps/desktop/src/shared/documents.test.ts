import { describe, expect, it } from 'vitest'
import { documentSaveLevel } from './documents'

const backup = { at: '2026-01-01T00:00:00.000Z', documentSeq: 4 }

describe('documentSaveLevel', () => {
  it('stays on this device while a push is still waiting', () => {
    expect(documentSaveLevel({ pending: 2, updateSeq: 4, backup })).toBe('device')
  })

  it('is on the server when nothing is waiting and no backup covers the document', () => {
    expect(
      documentSaveLevel({ pending: 0, updateSeq: 0, backup: { at: null, documentSeq: 0 } }),
    ).toBe('server')
    expect(documentSaveLevel({ pending: 0, updateSeq: 5, backup })).toBe('server')
  })

  it('is backed up only after a backup has passed the document', () => {
    expect(documentSaveLevel({ pending: 0, updateSeq: 4, backup })).toBe('backed-up')
  })

  it('stays on the server after an ack until that new seq is in a backup', () => {
    expect(documentSaveLevel({ pending: 1, updateSeq: 4, ackedSeq: 4, backup })).toBe('device')
    expect(documentSaveLevel({ pending: 0, updateSeq: 4, ackedSeq: 5, backup })).toBe('server')
    expect(
      documentSaveLevel({
        pending: 0,
        updateSeq: 5,
        ackedSeq: 5,
        backup: { ...backup, documentSeq: 5 },
      }),
    ).toBe('backed-up')
  })

  it('never treats a same-disk backup as backed up', () => {
    expect(
      documentSaveLevel({ pending: 0, updateSeq: 4, backup: { ...backup, sameDisk: true } }),
    ).toBe('server')
  })
})
