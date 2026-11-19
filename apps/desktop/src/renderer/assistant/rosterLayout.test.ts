import { describe, expect, it } from 'vitest'
import {
  pinnedColumns,
  previewMaxChars,
  ROSTER_MEDIUM_MIN,
  rosterLayout,
  SIDEBAR_RAIL_WIDTH,
  truncatePreview,
} from './rosterLayout'

describe('rosterLayout', () => {
  it('returns rail when collapsed regardless of width', () => {
    expect(SIDEBAR_RAIL_WIDTH).toBe(64)
    expect(ROSTER_MEDIUM_MIN).toBe(160)
    expect(rosterLayout(420, true)).toBe('rail')
    expect(rosterLayout(160, true)).toBe('rail')
  })

  it('splits expanded widths into wide and medium', () => {
    expect(rosterLayout(272, false)).toBe('wide')
    expect(rosterLayout(260, false)).toBe('wide')
    expect(rosterLayout(259, false)).toBe('medium')
    expect(rosterLayout(160, false)).toBe('medium')
  })
})

describe('pinnedColumns', () => {
  it('uses 3 columns in wide, 2 then 1 in medium, and 1 in rail', () => {
    expect(pinnedColumns(360, false)).toBe(3)
    expect(pinnedColumns(272, false)).toBe(3)
    expect(pinnedColumns(240, false)).toBe(2)
    expect(pinnedColumns(220, false)).toBe(1)
    expect(pinnedColumns(160, false)).toBe(1)
    expect(pinnedColumns(272, true)).toBe(1)
  })
})

describe('preview length', () => {
  it('shortens previews in medium', () => {
    expect(previewMaxChars('wide')).toBeGreaterThan(previewMaxChars('medium'))
    expect(previewMaxChars('rail')).toBe(0)
    const long = 'x'.repeat(80)
    expect(truncatePreview(long, 'medium').endsWith('…')).toBe(true)
    expect(truncatePreview(long, 'medium').length).toBeLessThanOrEqual(36)
    expect(truncatePreview('short', 'wide')).toBe('short')
  })
})
