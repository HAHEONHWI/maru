import { describe, expect, it } from 'vitest'
import { formatCountdown } from './countdown'

const NOW = Date.UTC(2026, 10, 15, 9, 0, 0)
const seconds = (n: number) => NOW + n * 1000

describe('formatCountdown', () => {
  it.each([
    [5, 'expires in 0:05'],
    [65, 'expires in 1:05'],
    [600, 'expires in 10:00'],
    [3599, 'expires in 59:59'],
    [3600, 'expires in 1:00:00'],
    [3725, 'expires in 1:02:05'],
    [24 * 3600, 'expires in 24:00:00'],
  ])('shows %i seconds as %s', (remaining, text) => {
    expect(formatCountdown(seconds(remaining), NOW)).toBe(text)
  })

  it('rounds a partial second up so the last second still shows', () => {
    expect(formatCountdown(NOW + 400, NOW)).toBe('expires in 0:01')
  })

  it.each([0, -1, -3600])('shows expired at %i seconds', (remaining) => {
    expect(formatCountdown(seconds(remaining), NOW)).toBe('expired')
  })
})
