import { afterEach, describe, expect, it } from 'vitest'
import { setCurrentLanguage } from './i18n'
import {
  DEFAULT_ROUTINE_TZ,
  buildCronFromDraft,
  buildInterval,
  buildOnce,
  describeEvery,
  humanSchedule,
  intervalFromMs,
  localDateTimeValue,
  parseCronToDraft,
  parseLocalDateTime,
  routineAllowsMultipleTimes,
  routineEditorFor,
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
      tz: DEFAULT_ROUTINE_TZ,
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

describe('routineEditorFor', () => {
  const base = { name: 'Job', cronExpr: null }

  it('gives weekday chips only to a day-and-time cron', () => {
    expect(routineEditorFor({ ...base, cronExpr: '30 7 * * 1-5' })).toEqual({ kind: 'weekly' })
    expect(routineEditorFor({ ...base, scheduleKind: 'cron', cronExpr: '*/15 * * * *' }).kind).toBe(
      'readonly',
    )
  })

  it('gives an interval field to repeating jobs', () => {
    expect(routineEditorFor({ ...base, scheduleKind: 'every', everyMs: 30 * 60_000 })).toEqual({
      kind: 'interval',
      amount: 30,
      unit: 'minutes',
    })
    expect(routineEditorFor({ ...base, scheduleKind: 'every', everyMs: 2 * 3_600_000 })).toEqual({
      kind: 'interval',
      amount: 2,
      unit: 'hours',
    })
    expect(routineEditorFor({ ...base, scheduleKind: 'every', everyMs: 1500 }).kind).toBe(
      'readonly',
    )
  })

  it('gives a date and time to one-shot jobs', () => {
    expect(routineEditorFor({ ...base, scheduleKind: 'at', atMs: 42 })).toEqual({
      kind: 'once',
      atMs: 42,
    })
  })

  it('keeps system jobs and event triggers read-only', () => {
    const heartbeat = { ...base, scheduleKind: 'every' as const, everyMs: 1_800_000, system: true }
    expect(routineEditorFor(heartbeat)).toMatchObject({
      kind: 'readonly',
      reason: expect.stringMatching(/System job/),
    })
    expect(routineEditorFor({ ...base, scheduleKind: 'other' }).kind).toBe('readonly')
  })

  it('treats a routine with no cron expression and no kind as read-only, never weekly', () => {
    expect(routineEditorFor(base).kind).toBe('readonly')
  })
})

describe('interval and one-shot builders', () => {
  it('round-trips whole minutes and hours', () => {
    expect(intervalFromMs(90 * 60_000)).toEqual({ amount: 90, unit: 'minutes' })
    expect(buildInterval(30, 'minutes')).toEqual({
      ok: true,
      value: 1_800_000,
      schedule: 'Every 30 minutes',
    })
    expect(buildInterval(0, 'hours').ok).toBe(false)
    expect(buildInterval(200, 'hours').ok).toBe(false)
  })

  it('accepts only a future one-shot time', () => {
    expect(buildOnce(null, 0).ok).toBe(false)
    expect(buildOnce(1000, 2000)).toEqual({ ok: false, error: 'Pick a time in the future.' })
    expect(buildOnce(3000, 2000).ok).toBe(true)
  })

  it('reads and writes datetime-local values in local time', () => {
    const ms = new Date(2026, 10, 20, 14, 30).getTime()
    expect(localDateTimeValue(ms)).toBe('2026-11-20T14:30')
    expect(parseLocalDateTime('2026-11-20T14:30')).toBe(ms)
    expect(parseLocalDateTime('tomorrow')).toBeNull()
  })
})

describe('Korean schedule text', () => {
  afterEach(() => setCurrentLanguage('en', []))

  it('describes schedules in natural Korean', () => {
    setCurrentLanguage('ko', ['ko-KR'])
    expect(humanSchedule([1, 2, 3, 4, 5], [{ hour: 9, minute: 0 }], 'Asia/Seoul')).toBe(
      '평일 오전 9:00 (Asia/Seoul)',
    )
    expect(humanSchedule([0, 1, 2, 3, 4, 5, 6], [{ hour: 18, minute: 30 }], 'Asia/Seoul')).toBe(
      '매일 오후 6:30 (Asia/Seoul)',
    )
    expect(describeEvery(2 * 3_600_000)).toBe('2시간마다')
    expect(buildOnce(1000, 2000)).toEqual({ ok: false, error: '앞으로 올 시간을 고르세요.' })
  })
})
