import { describe, expect, it } from 'vitest'
import { formatSchedule } from './schedule'

describe('formatSchedule', () => {
  it('turns weekday cron expressions into plain English', () => {
    expect(formatSchedule({ kind: 'cron', expr: '15 8 * * 1-5', tz: 'Asia/Seoul' })).toBe(
      'Weekdays at 8:15 AM (Asia/Seoul)',
    )
    expect(formatSchedule({ kind: 'cron', expr: '0 9 * * 0,6' })).toBe('Weekends at 9:00 AM')
    expect(formatSchedule({ kind: 'cron', expr: '0 22 * * 5' })).toBe('Fridays at 10:00 PM')
    expect(formatSchedule({ kind: 'cron', expr: '54 21 * * *' })).toBe('Every day at 9:54 PM')
  })

  it('describes every, at, and event schedules', () => {
    expect(formatSchedule({ kind: 'every', everyMs: 1_800_000 })).toBe('Every 30 minutes')
    expect(formatSchedule({ kind: 'at', at: '2026-11-19T10:00:00.000Z' })).toMatch(/^Once at /)
    expect(formatSchedule({ kind: 'event', source: 'gmail' })).toBe('On gmail events')
  })

  it('falls back for unknown shapes', () => {
    expect(formatSchedule(null)).toBe('Custom schedule')
    expect(formatSchedule({ kind: 'stream', command: 'tail -f log' })).toBe('Streaming tail -f log')
  })
})
