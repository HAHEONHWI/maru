import { describe, expect, it } from 'vitest'
import {
  buildCronFromDraft,
  parseCronToDraft,
  routineAllowsMultipleTimes,
} from './routine-schedule'

describe('parseCronToDraft', () => {
  it('parses weekday and multi-hour schedules', () => {
    expect(parseCronToDraft('15 8 * * 1-5', 'Asia/Seoul')).toEqual({
      days: [1, 2, 3, 4, 5],
      times: [{ hour: 8, minute: 15 }],
      tz: 'Asia/Seoul',
    })
    expect(parseCronToDraft('45 10,13,18 * * 1-5')).toEqual({
      days: [1, 2, 3, 4, 5],
      times: [
        { hour: 10, minute: 45 },
        { hour: 13, minute: 45 },
        { hour: 18, minute: 45 },
      ],
      tz: 'Asia/Seoul',
    })
  })

  it('returns null for interval crons that explode past the chip limit', () => {
    expect(parseCronToDraft('*/30 7-22 * * *')).toBeNull()
  })
})

describe('buildCronFromDraft', () => {
  it('builds Asia/Seoul cron expressions', () => {
    expect(
      buildCronFromDraft({
        days: [1, 2, 3, 4, 5],
        times: [{ hour: 8, minute: 15 }],
        tz: 'Asia/Seoul',
      }),
    ).toEqual({
      ok: true,
      expr: '15 8 * * 1-5',
      tz: 'Asia/Seoul',
      schedule: 'Weekdays at 8:15 AM (Asia/Seoul)',
    })
  })

  it('lists hours when times share a minute', () => {
    expect(
      buildCronFromDraft({
        days: [1, 2, 3, 4, 5],
        times: [
          { hour: 10, minute: 45 },
          { hour: 13, minute: 45 },
          { hour: 18, minute: 45 },
        ],
      }),
    ).toMatchObject({ ok: true, expr: '45 10,13,18 * * 1-5' })
  })

  it('rejects mixed hour and minute lists that are not a rectangle', () => {
    expect(
      buildCronFromDraft({
        days: [1, 2, 3, 4, 5],
        times: [
          { hour: 10, minute: 45 },
          { hour: 13, minute: 5 },
        ],
      }),
    ).toMatchObject({ ok: false })
  })
})

describe('routineAllowsMultipleTimes', () => {
  it('allows alert-style names and multi-time crons', () => {
    expect(routineAllowsMultipleTimes('Flow break alerts', '45 10 * * 1-5')).toBe(true)
    expect(routineAllowsMultipleTimes('Morning briefing', '45 10,13 * * 1-5')).toBe(true)
    expect(routineAllowsMultipleTimes('Morning briefing', '30 7 * * 1-5')).toBe(false)
  })
})
