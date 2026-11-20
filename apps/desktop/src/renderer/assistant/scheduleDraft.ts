import type { Routine, RoutineScheduleInput } from '../../shared/assistant'
import {
  buildCronFromDraft,
  buildInterval,
  buildOnce,
  buildWeeklyDraft,
  DEFAULT_ROUTINE_TZ,
  draftFromRoutine,
  localDateTimeValue,
  parseLocalDateTime,
  type IntervalUnit,
  type RoutineEditor,
  type RoutineScheduleDraft,
} from '../../shared/routine-schedule'

/** Everything the three editors can hold; only the one matching the routine is shown. */
export type ScheduleDraft = {
  weekly: RoutineScheduleDraft
  amount: string
  unit: IntervalUnit
  at: string
}

const HOUR_MS = 3_600_000

function weeklyDraft(routine: Routine): RoutineScheduleDraft {
  if (!routine.weekly) return draftFromRoutine(routine.cronExpr, routine.tz)
  return {
    days: [...routine.weekly.days],
    times: routine.weekly.times.map((time) => ({ ...time })),
    tz: routine.tz ?? DEFAULT_ROUTINE_TZ,
  }
}

export function initialDraft(routine: Routine, editor: RoutineEditor): ScheduleDraft {
  const at = editor.kind === 'once' && editor.atMs !== null ? editor.atMs : Date.now() + HOUR_MS
  return {
    weekly: weeklyDraft(routine),
    amount: editor.kind === 'interval' ? String(editor.amount) : '30',
    unit: editor.kind === 'interval' ? editor.unit : 'minutes',
    at: localDateTimeValue(at),
  }
}

export type BuiltSchedule =
  { ok: true; input: RoutineScheduleInput; schedule: string } | { ok: false; error: string }

export function buildScheduleInput(
  routine: Routine,
  editor: RoutineEditor,
  draft: ScheduleDraft,
  now: number,
): BuiltSchedule {
  switch (editor.kind) {
    case 'weekly': {
      const built =
        routine.backend === 'maru-server'
          ? buildWeeklyDraft(draft.weekly)
          : buildCronFromDraft(draft.weekly)
      if (!built.ok) return built
      return {
        ok: true,
        input: { days: draft.weekly.days, times: draft.weekly.times },
        schedule: built.schedule,
      }
    }
    case 'interval': {
      const amount = /^\d+$/.test(draft.amount.trim()) ? Number(draft.amount.trim()) : Number.NaN
      const built = buildInterval(amount, draft.unit)
      if (!built.ok) return built
      return { ok: true, input: { kind: 'every', everyMs: built.value }, schedule: built.schedule }
    }
    case 'once': {
      const built = buildOnce(parseLocalDateTime(draft.at), now)
      if (!built.ok) return built
      return { ok: true, input: { kind: 'at', atMs: built.value }, schedule: built.schedule }
    }
    case 'readonly':
      return { ok: false, error: editor.reason }
  }
}

export type RoutineKind = 'weekly' | 'interval' | 'once'

export const ROUTINE_KINDS: { id: RoutineKind; label: string }[] = [
  { id: 'weekly', label: 'Weekly' },
  { id: 'interval', label: 'Interval' },
  { id: 'once', label: 'Once' },
]

function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone
}

export function newRoutine(agentId: string, kind: RoutineKind, tz = localTimeZone()): Routine {
  const base: Routine = {
    id: '',
    name: '',
    agentId,
    enabled: true,
    schedule: '',
    cronExpr: null,
    tz: null,
    nextRunAt: null,
    lastStatus: null,
    sessionKey: null,
    backend: 'maru-server',
    prompt: '',
  }
  switch (kind) {
    case 'weekly':
      return {
        ...base,
        scheduleKind: 'cron',
        tz,
        weekly: { days: [1, 2, 3, 4, 5], times: [{ hour: 8, minute: 0 }] },
      }
    case 'interval':
      return { ...base, scheduleKind: 'every', everyMs: 30 * 60_000 }
    case 'once':
      return { ...base, scheduleKind: 'at', atMs: null }
  }
}
