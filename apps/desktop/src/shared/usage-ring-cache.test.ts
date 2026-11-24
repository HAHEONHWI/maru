import { afterEach, describe, expect, it } from 'vitest'
import { clearUsageRings, rememberUsageRing, usageRingFor } from './usage-ring-cache'

describe('usage ring cache', () => {
  afterEach(() => {
    clearUsageRings()
  })

  it('keeps the last settled fraction when a later read has no usage', () => {
    expect(usageRingFor('claude', 0.42, true)).toBe(0.42)
    expect(usageRingFor('claude', null, false)).toBe(0.42)
    expect(usageRingFor('claude', null, true)).toBe(0.42)
  })

  it('does not store a fraction that arrives while the snapshot is still loading', () => {
    expect(usageRingFor('claude', 0.2, false)).toBe(0.2)
    expect(usageRingFor('claude', null, true)).toBeNull()
  })

  it('remembers an explicit value and ignores a non-number', () => {
    rememberUsageRing('api', 1.4)
    rememberUsageRing('api', null)
    expect(usageRingFor('api', null, false)).toBe(1)
    clearUsageRings()
    expect(usageRingFor('missing', null, true)).toBeNull()
  })
})
