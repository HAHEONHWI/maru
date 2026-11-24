import { describe, expect, it } from 'vitest'
import { documentSaveLevel } from '../../../shared/documents'
import { documentHeader, formatWhen, revisionIsCurrent, savePlaceName } from './copy'

const NOW = Date.parse('2026-04-02T15:00:00.000Z')
const RECENT = new Date(NOW - 60 * 60 * 1000).toISOString()
const STALE = new Date(NOW - 49 * 60 * 60 * 1000).toISOString()

describe('document header copy', () => {
  it('names this Mac on macOS', () => {
    expect(savePlaceName('darwin')).toBe('this Mac')
    expect(savePlaceName('linux')).toBe('this computer')
  })

  it('moves from this Mac to the server to a backup and never skips back', () => {
    const backup = { at: null as string | null, documentSeq: 4 }
    const steps = [
      { pending: 2, updateSeq: 4, ackedSeq: 4, backup },
      { pending: 0, updateSeq: 4, ackedSeq: 5, backup },
      { pending: 0, updateSeq: 5, ackedSeq: 5, backup: { at: RECENT, documentSeq: 5 } },
    ]
    const labels = steps.map((step) => {
      const level = documentSaveLevel(step)
      return documentHeader({
        place: 'this Mac',
        pending: step.pending,
        offline: false,
        level,
        backup: step.backup,
        now: NOW,
      }).state
    })
    expect(labels).toEqual([
      'Saved on this Mac',
      'Saved on server',
      `Backed up ${formatWhen(RECENT, NOW)}`,
    ])
    const rank = (label: string): number => {
      if (label.startsWith('Saved on this')) return 0
      if (label === 'Saved on server') return 1
      return 2
    }
    for (let index = 1; index < labels.length; index += 1) {
      const previous = labels[index - 1]
      const current = labels[index]
      if (previous === undefined || current === undefined) continue
      expect(rank(current)).toBeGreaterThan(rank(previous))
    }
  })

  it('does not call a same-disk backup backed up', () => {
    const backup = { at: RECENT, documentSeq: 5, sameDisk: true }
    const level = documentSaveLevel({ pending: 0, updateSeq: 4, backup })
    const header = documentHeader({
      place: 'this Mac',
      pending: 0,
      offline: false,
      level,
      backup,
      now: NOW,
    })
    expect(level).toBe('server')
    expect(header.state).toBe('Saved on server')
    expect(header.state).not.toContain('Backed up')
    expect(header.lines).toContain('Backups are on the same disk as the data')
  })

  it('adds the offline and stale backup lines', () => {
    const backup = { at: STALE, documentSeq: 1 }
    const header = documentHeader({
      place: 'this computer',
      pending: 3,
      offline: true,
      level: 'device',
      backup,
      now: NOW,
    })
    expect(header.state).toBe('Saved on this computer')
    expect(header.lines).toContain('Offline, 3 changes waiting')
    expect(header.lines).toContain(`Not backed up since ${formatWhen(STALE, NOW)}`)
  })

  it('shows an agent revision only while it is under 30 days old', () => {
    expect(revisionIsCurrent(new Date(NOW - 29 * 24 * 60 * 60 * 1000).toISOString(), NOW)).toBe(
      true,
    )
    expect(revisionIsCurrent(new Date(NOW - 31 * 24 * 60 * 60 * 1000).toISOString(), NOW)).toBe(
      false,
    )
  })
})
