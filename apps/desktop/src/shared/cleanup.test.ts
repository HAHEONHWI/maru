import { describe, expect, it } from 'vitest'
import { CLEANUP_DEFAULTS, parseCleanupSettings } from './cleanup'

describe('parseCleanupSettings', () => {
  it('accepts defaults-shaped settings', () => {
    expect(parseCleanupSettings(CLEANUP_DEFAULTS)).toEqual(CLEANUP_DEFAULTS)
  })

  it('rejects a zero age', () => {
    expect(parseCleanupSettings({ ...CLEANUP_DEFAULTS, maxAgeDays: 0 })).toMatch(/Age/)
  })

  it('rejects a relative worktree root', () => {
    expect(parseCleanupSettings({ ...CLEANUP_DEFAULTS, worktreeRoots: ['relative/path'] })).toMatch(
      /absolute/,
    )
  })
})
