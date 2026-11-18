/** Turns a Gateway cron job `schedule` object into a short English phrase. */

import type { RoutineScheduleInput } from '../../shared/assistant'
import {
  buildCronFromDraft,
  DEFAULT_ROUTINE_TZ,
  describeEvery,
  describeOnce,
} from '../../shared/routine-schedule'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const

function parseDowToken(token: string): number | null {
  const lower = token.trim().toLowerCase()
  const named = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(lower.slice(0, 3))
  if (named >= 0) return named
  if (!/^\d+$/.test(token.trim())) return null
  const value = Number(token.trim())
  return value >= 0 && value <= 7 ? value % 7 : null
}

function expandDow(field: string): number[] | null {
  if (field === '*') return null
  const days = new Set<number>()
  for (const part of field.split(',')) {
    const [startRaw, endRaw] = part.split('-')
    const start = parseDowToken(startRaw ?? '')
    if (start === null) return null
    if (endRaw === undefined) {
      days.add(start)
      continue
    }
    const end = parseDowToken(endRaw)
    if (end === null) return null
    if (start <= end) {
      for (let day = start; day <= end; day++) days.add(day)
    } else {
      for (let day = start; day <= 6; day++) days.add(day)
      for (let day = 0; day <= end; day++) days.add(day)
    }
  }
  return [...days].sort((a, b) => a - b)
}

function formatClock(hour: number, minute: number): string {
  const suffix = hour >= 12 ? 'PM' : 'AM'
  const hour12 = hour % 12 === 0 ? 12 : hour % 12
  return `${hour12}:${String(minute).padStart(2, '0')} ${suffix}`
}

function weekdayLabel(day: number): string | null {
  const name = WEEKDAYS[day]
  return name ? `${name}s` : null
}

function describeDow(days: number[]): string | null {
  const key = days.join(',')
  if (key === '1,2,3,4,5') return 'Weekdays'
  if (key === '0,6') return 'Weekends'
  if (days.length === 7) return 'Every day'
  if (days.length === 0) return null
  const labels = days.map(weekdayLabel)
  if (labels.some((label) => label === null)) return null
  return labels.join(', ')
}

function formatCronExpr(expr: string, tz: string | null): string {
  const parts = expr.trim().split(/\s+/)
  if (parts.length < 5) return tz ? `${expr} (${tz})` : expr
  const [minuteRaw, hourRaw, , , dowRaw] = parts
  const minute = /^\d+$/.test(minuteRaw ?? '') ? Number(minuteRaw) : null
  const hour = /^\d+$/.test(hourRaw ?? '') ? Number(hourRaw) : null
  if (minute === null || hour === null || minute > 59 || hour > 23) {
    return tz ? `${expr} (${tz})` : expr
  }
  const clock = formatClock(hour, minute)
  const days = expandDow(dowRaw ?? '*')
  const when = days === null ? 'Every day' : describeDow(days)
  if (!when) return tz ? `${expr} (${tz})` : expr
  const base = when === 'Every day' ? `Every day at ${clock}` : `${when} at ${clock}`
  return tz ? `${base} (${tz})` : base
}

function formatAt(at: string): string {
  const ms = Date.parse(at)
  if (!Number.isFinite(ms)) return `Once at ${at}`
  return describeOnce(ms)
}

export function formatSchedule(raw: unknown): string {
  if (!isRecord(raw)) return 'Custom schedule'
  const kind = str(raw.kind)
  if (kind === 'cron') {
    const expr = str(raw.expr)
    return expr ? formatCronExpr(expr, str(raw.tz)) : 'Cron schedule'
  }
  if (kind === 'every') {
    const everyMs = num(raw.everyMs)
    return everyMs !== null && everyMs > 0 ? describeEvery(everyMs) : 'Repeating schedule'
  }
  if (kind === 'at') {
    const at = str(raw.at)
    return at ? formatAt(at) : 'One-shot schedule'
  }
  if (kind === 'event') {
    const source = str(raw.source)
    return source ? `On ${source} events` : 'On events'
  }
  if (kind === 'on-exit') {
    const command = str(raw.command)
    return command ? `When ${command} exits` : 'When a process exits'
  }
  if (kind === 'stream') {
    const command = str(raw.command)
    return command ? `Streaming ${command}` : 'Streaming trigger'
  }
  return kind ? `${kind} schedule` : 'Custom schedule'
}

/** Validates a renderer schedule: a weekly cron (days + times), an interval, or a one-shot time. */
export function parseRoutineScheduleInput(raw: unknown): RoutineScheduleInput | null {
  if (typeof raw !== 'object' || raw === null) return null
  const value = raw as Record<string, unknown>
  const finite = (input: unknown): input is number =>
    typeof input === 'number' && Number.isFinite(input)
  if (value.kind === 'every') {
    return finite(value.everyMs) && value.everyMs > 0
      ? { kind: 'every', everyMs: value.everyMs }
      : null
  }
  if (value.kind === 'at') return finite(value.atMs) ? { kind: 'at', atMs: value.atMs } : null
  if (value.kind !== undefined && value.kind !== 'cron') return null
  if (!Array.isArray(value.days) || !Array.isArray(value.times)) return null
  const days = value.days.filter((day): day is number => typeof day === 'number')
  const times = value.times.flatMap((time): { hour: number; minute: number }[] => {
    if (typeof time !== 'object' || time === null) return []
    const row = time as Record<string, unknown>
    if (typeof row.hour !== 'number' || typeof row.minute !== 'number') return []
    return [{ hour: row.hour, minute: row.minute }]
  })
  return { days, times }
}

export type RoutineSchedulePatch =
  { ok: true; schedule: Record<string, unknown> } | { ok: false; error: string }

/** The `cron.update` schedule object for an edited routine (`every` / `at` / weekly `cron`). */
export function routineSchedulePatch(input: RoutineScheduleInput): RoutineSchedulePatch {
  if (input.kind === 'every') {
    if (!Number.isInteger(input.everyMs) || input.everyMs < 60_000) {
      return { ok: false, error: 'Pick an interval of at least one minute.' }
    }
    return { ok: true, schedule: { kind: 'every', everyMs: input.everyMs } }
  }
  if (input.kind === 'at') {
    return { ok: true, schedule: { kind: 'at', at: new Date(input.atMs).toISOString() } }
  }
  const built = buildCronFromDraft({ days: input.days, times: input.times, tz: DEFAULT_ROUTINE_TZ })
  if (!built.ok) return { ok: false, error: built.error }
  return { ok: true, schedule: { kind: 'cron', expr: built.expr, tz: built.tz } }
}
