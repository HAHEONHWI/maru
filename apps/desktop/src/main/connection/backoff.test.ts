import { describe, expect, it } from 'vitest'
import { backoffDelay } from './backoff'

describe('backoffDelay', () => {
  it('starts at one second and doubles up to a thirty second cap', () => {
    const delays = [0, 1, 2, 3, 4, 5, 6, 20].map((attempt) => backoffDelay(attempt, () => 0))
    expect(delays).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000])
  })

  it('keeps jittered delays between one and thirty seconds', () => {
    for (let attempt = 0; attempt < 40; attempt++) {
      for (const random of [0, 0.5, 0.999]) {
        const delay = backoffDelay(attempt, () => random)
        expect(delay).toBeGreaterThanOrEqual(1_000)
        expect(delay).toBeLessThanOrEqual(30_000)
      }
    }
    expect(backoffDelay(0, () => 0.999)).toBeGreaterThan(backoffDelay(0, () => 0))
  })
})
