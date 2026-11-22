/** Day-of-week and clock times to cron expressions for routine schedule editing. */

export type ClockTime = { hour: number; minute: number }

export type RoutineScheduleDraft = {
  days: number[]
  times: ClockTime[]
  tz: string
}

/** The time zone of this computer, used when a routine has none of its own. */
function localTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

export const DEFAULT_ROUTINE_TZ = localTimeZone()

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

export const WEEKDAY_CHIPS: { day: number; label: string }[] = DAY_NAMES.map((label, day) => ({
  day,
  label,
}))

function parseDowToken(token: string): number | null {
  const lower = token.trim().toLowerCase()
  const named = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(lower.slice(0, 3))
  if (named >= 0) return named
  if (!/^\d+$/.test(token.trim())) return null
  const value = Number(token.trim())
  return value >= 0 && value <= 7 ? value % 7 : null
}

/** Expands a cron day-of-week field into 0-6 (Sunday = 0). Star means all days. */
export function expandDow(field: string): number[] | null {
  if (field === '*') return [0, 1, 2, 3, 4, 5, 6]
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

function expandNumberField(field: string, min: number, max: number): number[] | null {
  if (field === '*') return null
  if (field.startsWith('*/')) {
    const step = Number(field.slice(2))
    if (!Number.isInteger(step) || step <= 0) return null
    const values: number[] = []
    for (let value = min; value <= max; value += step) values.push(value)
    return values
  }
  const values = new Set<number>()
  for (const part of field.split(',')) {
    const [rangeRaw, stepRaw] = part.split('/')
    const step = stepRaw === undefined ? 1 : Number(stepRaw)
    if (!Number.isInteger(step) || step <= 0) return null
    const [startRaw, endRaw] = (rangeRaw ?? '').split('-')
    if (!/^\d+$/.test(startRaw ?? '')) return null
    const start = Number(startRaw)
    if (start < min || start > max) return null
    if (endRaw === undefined) {
      values.add(start)
      continue
    }
    if (!/^\d+$/.test(endRaw)) return null
    const end = Number(endRaw)
    if (end < min || end > max) return null
    if (start <= end) {
      for (let value = start; value <= end; value += step) values.add(value)
    } else {
      for (let value = start; value <= max; value += step) values.add(value)
      for (let value = min; value <= end; value += step) values.add(value)
    }
  }
  return [...values].sort((a, b) => a - b)
}

function clockKey(time: ClockTime): string {
  return `${time.hour}:${time.minute}`
}

function sortTimes(times: ClockTime[]): ClockTime[] {
  return [...times].sort((a, b) => a.hour - b.hour || a.minute - b.minute)
}

function uniqueTimes(times: ClockTime[]): ClockTime[] {
  const seen = new Set<string>()
  const out: ClockTime[] = []
  for (const time of sortTimes(times)) {
    const key = clockKey(time)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(time)
  }
  return out
}

/**
 * Parses a 5-field cron into days + discrete times when the minute/hour fields
 * are lists or ranges (no unbounded star). Step fields like every-N-minutes
 * expand when the result stays small enough for a chip editor.
 */
export function parseCronToDraft(
  expr: string,
  tz: string | null | undefined = DEFAULT_ROUTINE_TZ,
): RoutineScheduleDraft | null {
  const parts = expr.trim().split(/\s+/)
  if (parts.length < 5) return null
  const [minuteRaw, hourRaw, domRaw, monthRaw, dowRaw] = parts
  if (domRaw !== '*' || monthRaw !== '*') return null
  const days = expandDow(dowRaw ?? '*')
  if (!days || days.length === 0) return null

  const minutes = expandNumberField(minuteRaw ?? '', 0, 59)
  const hours = expandNumberField(hourRaw ?? '', 0, 23)
  if (!minutes || !hours || minutes.length === 0 || hours.length === 0) return null
  if (minutes.length * hours.length > 24) return null

  const times: ClockTime[] = []
  for (const hour of hours) {
    for (const minute of minutes) times.push({ hour, minute })
  }
  return { days, times: uniqueTimes(times), tz: tz && tz !== '' ? tz : DEFAULT_ROUTINE_TZ }
}

export type BuildCronResult =
  { ok: true; expr: string; tz: string; schedule: string } | { ok: false; error: string }

function formatClock(hour: number, minute: number): string {
  const suffix = hour >= 12 ? 'PM' : 'AM'
  const hour12 = hour % 12 === 0 ? 12 : hour % 12
  const minutes = String(minute).padStart(2, '0')
  return String(hour12) + ':' + minutes + ' ' + suffix
}

function describeDays(days: number[]): string | null {
  const key = [...days].sort((a, b) => a - b).join(',')
  if (key === '1,2,3,4,5') return 'Weekdays'
  if (key === '0,6') return 'Weekends'
  if (days.length === 7) return 'Every day'
  if (days.length === 0) return null
  const labels = days.map((day) => {
    const name = DAY_NAMES[day]
    return name ? `${name}s` : null
  })
  if (labels.some((label) => label === null)) return null
  return labels.join(', ')
}

function formatDowField(days: number[]): string {
  const sorted = [...new Set(days)].sort((a, b) => a - b)
  if (sorted.length === 7) return '*'
  if (sorted.join(',') === '1,2,3,4,5') return '1-5'
  if (sorted.join(',') === '0,6') return '0,6'
  // Compress contiguous runs: 1,2,3 → 1-3
  const first = sorted[0]
  if (first === undefined) return '*'
  const parts: string[] = []
  let start = first
  let prev = first
  for (let i = 1; i <= sorted.length; i++) {
    const current = sorted[i]
    if (current === prev + 1) {
      prev = current
      continue
    }
    parts.push(start === prev ? String(start) : `${start}-${prev}`)
    if (current === undefined) break
    start = current
    prev = current
  }
  return parts.join(',')
}

export function humanSchedule(days: number[], times: ClockTime[], tz: string): string {
  const when = describeDays(days) ?? 'Custom days'
  const clocks = times.map((time) => formatClock(time.hour, time.minute))
  const at =
    clocks.length === 1 ? `at ${clocks[0]}` : clocks.length === 0 ? '' : `at ${clocks.join(', ')}`
  const base = when === 'Every day' ? `Every day ${at}`.trim() : `${when} ${at}`.trim()
  return `${base} (${tz})`
}

/**
 * Builds a cron expression from days + times.
 * Multiple times must share one minute (hours listed) or one hour (minutes listed),
 * or form a full hour×minute rectangle so a single cron field pair stays exact.
 */
export function buildCronFromDraft(draft: {
  days: number[]
  times: ClockTime[]
  tz?: string
}): BuildCronResult {
  const tz = draft.tz && draft.tz !== '' ? draft.tz : DEFAULT_ROUTINE_TZ
  const days = [...new Set(draft.days.filter((day) => day >= 0 && day <= 6))].sort((a, b) => a - b)
  if (days.length === 0) return { ok: false, error: 'Pick at least one day of the week.' }

  const times = uniqueTimes(
    draft.times.filter(
      (time) =>
        Number.isInteger(time.hour) &&
        Number.isInteger(time.minute) &&
        time.hour >= 0 &&
        time.hour <= 23 &&
        time.minute >= 0 &&
        time.minute <= 59,
    ),
  )
  if (times.length === 0) return { ok: false, error: 'Add at least one time.' }

  const hours = [...new Set(times.map((time) => time.hour))].sort((a, b) => a - b)
  const minutes = [...new Set(times.map((time) => time.minute))].sort((a, b) => a - b)
  const rectangle = hours.length * minutes.length
  if (times.length !== rectangle) {
    return {
      ok: false,
      error:
        'Multiple times must share the same minutes (e.g. 9:00 and 12:00) or the same hour, or cover every hour×minute pair.',
    }
  }

  const expr = `${minutes.join(',')} ${hours.join(',')} * * ${formatDowField(days)}`
  return { ok: true, expr, tz, schedule: humanSchedule(days, times, tz) }
}

export function draftFromRoutine(cronExpr: string | null, tz: string | null): RoutineScheduleDraft {
  if (cronExpr) {
    const parsed = parseCronToDraft(cronExpr, tz)
    if (parsed) return parsed
  }
  return {
    days: [1, 2, 3, 4, 5],
    times: [{ hour: 8, minute: 0 }],
    tz: tz && tz !== '' ? tz : DEFAULT_ROUTINE_TZ,
  }
}

export function timeInputValue(time: ClockTime): string {
  return `${String(time.hour).padStart(2, '0')}:${String(time.minute).padStart(2, '0')}`
}

export function parseTimeInput(value: string): ClockTime | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim())
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null
  return { hour, minute }
}

export function buildWeeklyDraft(
  draft: RoutineScheduleDraft,
): { ok: true; schedule: string } | { ok: false; error: string } {
  if (draft.days.length === 0) return { ok: false, error: 'Pick at least one day.' }
  if (draft.times.length === 0) return { ok: false, error: 'Add at least one time.' }
  const times = uniqueTimes(draft.times)
  if (times.length !== draft.times.length)
    return { ok: false, error: 'Each time can be listed once.' }
  return { ok: true, schedule: humanSchedule(draft.days, times, draft.tz) }
}

/** Alert-style jobs show an “Add time” control by default. */
export function routineAllowsMultipleTimes(name: string, cronExpr: string | null): boolean {
  if (/alert|break|check|triage|digest/i.test(name)) return true
  if (!cronExpr) return false
  const draft = parseCronToDraft(cronExpr)
  return (draft?.times.length ?? 0) > 1
}

/** Gateway `schedule.kind` of a cron job, as far as Maru edits it. */
export type RoutineScheduleKind = 'cron' | 'every' | 'at' | 'other'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS

export type IntervalUnit = 'minutes' | 'hours'

export const INTERVAL_UNIT_MS: Record<IntervalUnit, number> = {
  minutes: MINUTE_MS,
  hours: HOUR_MS,
}

/** Which editor a routine gets in Settings → Briefings and the schedule dialog. */
export type RoutineEditor =
  | { kind: 'weekly' }
  | { kind: 'interval'; amount: number; unit: IntervalUnit }
  | { kind: 'once'; atMs: number | null }
  | { kind: 'readonly'; reason: string }

export type RoutineEditorInput = {
  name: string
  cronExpr: string | null
  scheduleKind?: RoutineScheduleKind
  everyMs?: number | null
  atMs?: number | null
  system?: boolean
  weekly?: { days: number[]; times: ClockTime[] }
}

export function intervalFromMs(everyMs: number): { amount: number; unit: IntervalUnit } | null {
  if (!Number.isInteger(everyMs) || everyMs <= 0 || everyMs % MINUTE_MS !== 0) return null
  if (everyMs % HOUR_MS === 0) return { amount: everyMs / HOUR_MS, unit: 'hours' }
  return { amount: everyMs / MINUTE_MS, unit: 'minutes' }
}

/**
 * Picks the editor that matches how the Gateway schedules the job. Weekday chips only
 * fit a day-and-time cron; intervals and one-shot jobs get their own field, and system
 * jobs or triggers Maru cannot express stay read-only so a save never rewrites them.
 */
export function routineEditorFor(routine: RoutineEditorInput): RoutineEditor {
  if (routine.system) {
    return {
      kind: 'readonly',
      reason: 'System job. Maru cannot change its schedule.',
    }
  }
  if (routine.weekly) return { kind: 'weekly' }
  const kind = routine.scheduleKind ?? (routine.cronExpr ? 'cron' : 'other')
  if (kind === 'cron') {
    if (routine.cronExpr && parseCronToDraft(routine.cronExpr)) return { kind: 'weekly' }
    return {
      kind: 'readonly',
      reason: routine.cronExpr
        ? `Custom cron expression (${routine.cronExpr}). Edit it on the Gateway.`
        : 'This cron job has no expression Maru can read.',
    }
  }
  if (kind === 'every') {
    const interval = intervalFromMs(routine.everyMs ?? 0)
    if (interval) return { kind: 'interval', ...interval }
    return {
      kind: 'readonly',
      reason: 'This interval is shorter than a minute or uneven. Edit it on the Gateway.',
    }
  }
  if (kind === 'at') return { kind: 'once', atMs: routine.atMs ?? null }
  return {
    kind: 'readonly',
    reason: 'This routine runs on a trigger, not a clock. Edit it on the Gateway.',
  }
}

export function describeEvery(everyMs: number): string {
  if (everyMs % HOUR_MS === 0) {
    const hours = everyMs / HOUR_MS
    return hours === 1 ? 'Every hour' : `Every ${hours} hours`
  }
  if (everyMs % MINUTE_MS === 0) {
    const minutes = everyMs / MINUTE_MS
    return minutes === 1 ? 'Every minute' : `Every ${minutes} minutes`
  }
  if (everyMs % 1000 === 0) {
    const seconds = everyMs / 1000
    return seconds === 1 ? 'Every second' : `Every ${seconds} seconds`
  }
  return `Every ${everyMs} ms`
}

export function describeOnce(atMs: number): string {
  return `Once at ${new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(atMs)}`
}

/** Longest interval the editor offers: one week. */
const INTERVAL_MAX_MS = 7 * 24 * HOUR_MS

export type BuildScheduleResult<T> =
  { ok: true; value: T; schedule: string } | { ok: false; error: string }

export function buildInterval(amount: number, unit: IntervalUnit): BuildScheduleResult<number> {
  if (!Number.isInteger(amount) || amount < 1) {
    return { ok: false, error: 'Enter a whole number of minutes or hours, 1 or more.' }
  }
  const everyMs = amount * INTERVAL_UNIT_MS[unit]
  if (everyMs > INTERVAL_MAX_MS) return { ok: false, error: 'Pick an interval of a week or less.' }
  return { ok: true, value: everyMs, schedule: describeEvery(everyMs) }
}

export function buildOnce(atMs: number | null, now: number): BuildScheduleResult<number> {
  if (atMs === null || !Number.isFinite(atMs)) return { ok: false, error: 'Pick a date and time.' }
  if (atMs <= now) return { ok: false, error: 'Pick a time in the future.' }
  return { ok: true, value: atMs, schedule: describeOnce(atMs) }
}

/** `YYYY-MM-DDTHH:mm` in local time, the value format of `<input type="datetime-local">`. */
export function localDateTimeValue(ms: number): string {
  const date = new Date(ms)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function parseLocalDateTime(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null
  const ms = new Date(value).getTime()
  return Number.isFinite(ms) ? ms : null
}
