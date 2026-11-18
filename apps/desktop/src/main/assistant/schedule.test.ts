import { describe, expect, it } from 'vitest'
import { formatSchedule, parseRoutineScheduleInput, routineSchedulePatch } from './schedule'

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

describe('routine schedule edits', () => {
  it('validates the three schedule shapes from the renderer', () => {
    expect(parseRoutineScheduleInput({ days: [1], times: [{ hour: 9, minute: 0 }] })).toEqual({
      days: [1],
      times: [{ hour: 9, minute: 0 }],
    })
    expect(parseRoutineScheduleInput({ kind: 'every', everyMs: 60_000 })).toEqual({
      kind: 'every',
      everyMs: 60_000,
    })
    expect(parseRoutineScheduleInput({ kind: 'at', atMs: 5 })).toEqual({ kind: 'at', atMs: 5 })
    expect(parseRoutineScheduleInput({ kind: 'every', everyMs: -1 })).toBeNull()
    expect(parseRoutineScheduleInput({ kind: 'event' })).toBeNull()
    expect(parseRoutineScheduleInput(null)).toBeNull()
  })

  it('patches the Gateway with the same schedule kind the job had', () => {
    expect(routineSchedulePatch({ kind: 'every', everyMs: 1_800_000 })).toEqual({
      ok: true,
      schedule: { kind: 'every', everyMs: 1_800_000 },
    })
    expect(routineSchedulePatch({ kind: 'at', atMs: Date.UTC(2026, 10, 20, 5, 30) })).toEqual({
      ok: true,
      schedule: { kind: 'at', at: '2026-11-20T05:30:00.000Z' },
    })
    expect(routineSchedulePatch({ days: [1, 2, 3, 4, 5], times: [{ hour: 7, minute: 30 }] })).toEqual(
      { ok: true, schedule: { kind: 'cron', expr: '30 7 * * 1-5', tz: 'Asia/Seoul' } },
    )
    expect(routineSchedulePatch({ kind: 'every', everyMs: 1000 }).ok).toBe(false)
  })
})
