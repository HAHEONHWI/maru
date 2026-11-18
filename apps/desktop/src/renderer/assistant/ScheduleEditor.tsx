import * as Dialog from '@radix-ui/react-dialog'
import * as RadioGroup from '@radix-ui/react-radio-group'
import { useId, useState } from 'react'
import type { Routine, RoutineScheduleInput } from '../../shared/assistant'
import {
  buildCronFromDraft,
  buildInterval,
  buildOnce,
  draftFromRoutine,
  localDateTimeValue,
  parseLocalDateTime,
  routineAllowsMultipleTimes,
  routineEditorFor,
  WEEKDAY_CHIPS,
  type ClockTime,
  type IntervalUnit,
  type RoutineEditor,
  type RoutineScheduleDraft,
} from '../../shared/routine-schedule'
import { useAssistant, usePortalContainer } from './context'
import { Icon } from './icons'

function toggleDay(days: number[], day: number): number[] {
  return days.includes(day)
    ? days.filter((value) => value !== day)
    : [...days, day].sort((a, b) => a - b)
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function parsePart(raw: string, max: number): number | null {
  if (!/^\d{1,2}$/.test(raw)) return null
  const value = Number(raw)
  return value <= max ? value : null
}

function TimePart({
  value,
  max,
  label,
  disabled,
  onChange,
}: {
  value: number
  max: number
  label: string
  disabled?: boolean
  onChange(value: number): void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const shown = draft ?? pad2(value)
  return (
    <input
      className="time-field-part"
      role="spinbutton"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      inputMode="numeric"
      disabled={disabled}
      value={shown}
      onFocus={(event) => {
        setDraft(pad2(value))
        event.currentTarget.select()
      }}
      onBlur={() => {
        if (draft !== null) {
          const parsed = parsePart(draft, max)
          if (parsed !== null) onChange(parsed)
        }
        setDraft(null)
      }}
      onChange={(event) => {
        const raw = event.target.value.replace(/\D/g, '').slice(0, 2)
        setDraft(raw)
        const parsed = parsePart(raw, max)
        if (parsed !== null) onChange(parsed)
      }}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
        event.preventDefault()
        const delta = event.key === 'ArrowUp' ? 1 : -1
        const next = (value + delta + max + 1) % (max + 1)
        setDraft(pad2(next))
        onChange(next)
      }}
    />
  )
}

function TimeField({
  time,
  label,
  disabled,
  onChange,
}: {
  time: ClockTime
  label: string
  disabled?: boolean
  onChange(time: ClockTime): void
}) {
  return (
    <div className="time-field" role="group" aria-label={label}>
      <Icon name="clock" size={14} />
      <TimePart
        value={time.hour}
        max={23}
        label={`${label} hour`}
        disabled={disabled}
        onChange={(hour) => onChange({ ...time, hour })}
      />
      <span className="time-field-colon" aria-hidden="true">
        :
      </span>
      <TimePart
        value={time.minute}
        max={59}
        label={`${label} minute`}
        disabled={disabled}
        onChange={(minute) => onChange({ ...time, minute })}
      />
    </div>
  )
}

function WeeklyFields({
  draft,
  allowMultiple,
  disabled,
  onChange,
}: {
  draft: RoutineScheduleDraft
  allowMultiple: boolean
  disabled?: boolean
  onChange(draft: RoutineScheduleDraft): void
}) {
  const setTime = (index: number, next: ClockTime) => {
    onChange({ ...draft, times: draft.times.map((time, i) => (i === index ? next : time)) })
  }
  const addTime = () => {
    const last = draft.times[draft.times.length - 1]
    const next: ClockTime = last
      ? { hour: Math.min(23, last.hour + 1), minute: last.minute }
      : { hour: 9, minute: 0 }
    onChange({ ...draft, times: [...draft.times, next] })
  }
  const removeTime = (index: number) => {
    if (draft.times.length <= 1) return
    onChange({ ...draft, times: draft.times.filter((_, i) => i !== index) })
  }

  return (
    <div className="schedule-editor">
      <div className="schedule-day-chips" role="group" aria-label="Days of the week">
        {WEEKDAY_CHIPS.map((chip) => {
          const pressed = draft.days.includes(chip.day)
          return (
            <button
              key={chip.day}
              type="button"
              className="schedule-day-chip"
              aria-pressed={pressed}
              disabled={disabled}
              onClick={() => onChange({ ...draft, days: toggleDay(draft.days, chip.day) })}
            >
              {chip.label}
            </button>
          )
        })}
      </div>
      <ul className="schedule-times">
        {draft.times.map((time, index) => (
          <li key={index} className="schedule-time-row">
            <TimeField
              time={time}
              label={draft.times.length > 1 ? `Time ${index + 1}` : 'Time'}
              disabled={disabled}
              onChange={(next) => setTime(index, next)}
            />
            {allowMultiple && draft.times.length > 1 && (
              <button
                type="button"
                className="schedule-time-remove"
                aria-label={`Remove time ${index + 1}`}
                disabled={disabled}
                onClick={() => removeTime(index)}
              >
                <Icon name="close" size={14} />
              </button>
            )}
          </li>
        ))}
      </ul>
      {allowMultiple && (
        <button type="button" className="schedule-add-time" disabled={disabled} onClick={addTime}>
          Add time
        </button>
      )}
      <p className="schedule-tz">Timezone {draft.tz}</p>
    </div>
  )
}

/** Everything the three editors can hold; only the one matching the routine is shown. */
type ScheduleDraft = {
  weekly: RoutineScheduleDraft
  amount: string
  unit: IntervalUnit
  at: string
}

const HOUR_MS = 3_600_000

function initialDraft(routine: Routine, editor: RoutineEditor): ScheduleDraft {
  const at = editor.kind === 'once' && editor.atMs !== null ? editor.atMs : Date.now() + HOUR_MS
  return {
    weekly: draftFromRoutine(routine.cronExpr, routine.tz),
    amount: editor.kind === 'interval' ? String(editor.amount) : '30',
    unit: editor.kind === 'interval' ? editor.unit : 'minutes',
    at: localDateTimeValue(at),
  }
}

type BuiltSchedule =
  | { ok: true; input: RoutineScheduleInput; schedule: string }
  | { ok: false; error: string }

/** Validates the visible editor and turns it into a `cron.update` request. */
export function buildScheduleInput(
  editor: RoutineEditor,
  draft: ScheduleDraft,
  now: number,
): BuiltSchedule {
  switch (editor.kind) {
    case 'weekly': {
      const built = buildCronFromDraft(draft.weekly)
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

const UNITS: { id: IntervalUnit; label: string }[] = [
  { id: 'minutes', label: 'Minutes' },
  { id: 'hours', label: 'Hours' },
]

function IntervalFields({
  amount,
  unit,
  disabled,
  onChange,
}: {
  amount: string
  unit: IntervalUnit
  disabled?: boolean
  onChange(next: { amount: string; unit: IntervalUnit }): void
}) {
  const id = useId()
  return (
    <div className="schedule-editor">
      <div className="schedule-interval">
        <label className="schedule-field-label" htmlFor={id}>
          Every
        </label>
        <input
          id={id}
          className="text-input schedule-interval-amount"
          inputMode="numeric"
          disabled={disabled}
          value={amount}
          onChange={(event) =>
            onChange({ amount: event.target.value.replace(/\D/g, '').slice(0, 4), unit })
          }
        />
        <RadioGroup.Root
          className="segmented"
          aria-label="Interval unit"
          orientation="horizontal"
          value={unit}
          disabled={disabled}
          onValueChange={(value) => {
            const next = UNITS.find((candidate) => candidate.id === value)
            if (next) onChange({ amount, unit: next.id })
          }}
        >
          {UNITS.map((candidate) => (
            <RadioGroup.Item key={candidate.id} value={candidate.id} className="segment">
              {candidate.label}
            </RadioGroup.Item>
          ))}
        </RadioGroup.Root>
      </div>
    </div>
  )
}

function OnceFields({
  value,
  disabled,
  onChange,
}: {
  value: string
  disabled?: boolean
  onChange(value: string): void
}) {
  const id = useId()
  return (
    <div className="schedule-editor">
      <div className="schedule-interval">
        <label className="schedule-field-label" htmlFor={id}>
          Runs once at
        </label>
        <input
          id={id}
          type="datetime-local"
          className="text-input schedule-once-input"
          disabled={disabled}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
      <p className="schedule-tz">In this computer's time zone.</p>
    </div>
  )
}

function ScheduleFields({
  routine,
  editor,
  draft,
  disabled,
  onChange,
}: {
  routine: Routine
  editor: RoutineEditor
  draft: ScheduleDraft
  disabled?: boolean
  onChange(draft: ScheduleDraft): void
}) {
  switch (editor.kind) {
    case 'weekly':
      return (
        <WeeklyFields
          draft={draft.weekly}
          allowMultiple={routineAllowsMultipleTimes(routine.name, routine.cronExpr)}
          disabled={disabled}
          onChange={(weekly) => onChange({ ...draft, weekly })}
        />
      )
    case 'interval':
      return (
        <IntervalFields
          amount={draft.amount}
          unit={draft.unit}
          disabled={disabled}
          onChange={(next) => onChange({ ...draft, ...next })}
        />
      )
    case 'once':
      return (
        <OnceFields
          value={draft.at}
          disabled={disabled}
          onChange={(at) => onChange({ ...draft, at })}
        />
      )
    case 'readonly':
      return <p className="schedule-editor-note">{editor.reason}</p>
  }
}

const DIALOG_HINT: Record<RoutineEditor['kind'], string> = {
  weekly: 'Pick the days and times. Maru saves a cron expression.',
  interval: 'Pick how often it repeats.',
  once: 'Pick when it runs.',
  readonly: 'This schedule is not editable here.',
}

type DialogProps = {
  routine: Routine
  open: boolean
  onOpenChange(open: boolean): void
  onSaved?(scheduleLabel: string): void
  onError?(error: string): void
}

export function ScheduleEditorDialog({
  routine,
  open,
  onOpenChange,
  onSaved,
  onError,
}: DialogProps) {
  const { store } = useAssistant()
  const container = usePortalContainer()
  const editor = routineEditorFor(routine)
  const [draft, setDraft] = useState(() => initialDraft(routine, editor))
  const [saving, setSaving] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)

  const setOpen = (next: boolean) => {
    if (next) {
      setDraft(initialDraft(routine, editor))
      setLocalError(null)
    }
    onOpenChange(next)
  }

  const save = () => {
    const built = buildScheduleInput(editor, draft, Date.now())
    if (!built.ok) {
      setLocalError(built.error)
      return
    }
    setSaving(true)
    setLocalError(null)
    onSaved?.(built.schedule)
    void store.updateRoutineSchedule(routine.id, built.input).then((result) => {
      setSaving(false)
      if (!result.ok) {
        onError?.(result.error)
        setLocalError(result.error)
        return
      }
      onOpenChange(false)
    })
  }

  return (
    <Dialog.Root open={open} onOpenChange={(next) => !saving && setOpen(next)}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="scrim" data-align="center" />
        <Dialog.Content className="schedule-editor-dialog">
          <Dialog.Title className="schedule-editor-dialog-title">
            Edit schedule · {routine.name}
          </Dialog.Title>
          <Dialog.Description className="schedule-editor-dialog-description">
            {editor.kind === 'weekly'
              ? `Pick the days and times. Maru saves a cron expression in ${draft.weekly.tz}.`
              : DIALOG_HINT[editor.kind]}
          </Dialog.Description>
          <ScheduleFields
            routine={routine}
            editor={editor}
            draft={draft}
            disabled={saving}
            onChange={setDraft}
          />
          {localError && (
            <p className="schedule-editor-error" role="alert">
              {localError}
            </p>
          )}
          <div className="schedule-editor-dialog-actions">
            <Dialog.Close asChild>
              <button type="button" className="text-button" disabled={saving}>
                {editor.kind === 'readonly' ? 'Close' : 'Cancel'}
              </button>
            </Dialog.Close>
            {editor.kind !== 'readonly' && (
              <button
                type="button"
                className="text-button"
                data-variant="primary"
                disabled={saving}
                onClick={save}
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/** Inline editor for Settings → Briefings. Remount with a key when the Gateway refresh changes. */
export function ScheduleEditorInline({
  routine,
  onError,
}: {
  routine: Routine
  onError?(error: string): void
}) {
  const { store } = useAssistant()
  const editor = routineEditorFor(routine)
  const [draft, setDraft] = useState(() => initialDraft(routine, editor))
  const [optimistic, setOptimistic] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const label = optimistic ?? routine.schedule

  const save = () => {
    const built = buildScheduleInput(editor, draft, Date.now())
    if (!built.ok) {
      setError(built.error)
      return
    }
    setSaving(true)
    setError(null)
    setOptimistic(built.schedule)
    void store.updateRoutineSchedule(routine.id, built.input).then((result) => {
      setSaving(false)
      setOptimistic(null)
      if (!result.ok) {
        setError(result.error)
        onError?.(result.error)
      }
    })
  }

  return (
    <div className="briefing-schedule-card" data-editor={editor.kind}>
      <div className="briefing-schedule-card-header">
        <h5 className="briefing-schedule-card-title">{routine.name}</h5>
        <p className="briefing-schedule-card-label">{label}</p>
      </div>
      <ScheduleFields
        routine={routine}
        editor={editor}
        draft={draft}
        disabled={saving}
        onChange={(next) => {
          setDraft(next)
          setError(null)
        }}
      />
      {error && (
        <p className="schedule-editor-error" role="alert">
          {error}
        </p>
      )}
      {editor.kind !== 'readonly' && (
        <div className="briefing-schedule-card-actions">
          <button
            type="button"
            className="text-button"
            data-variant="primary"
            disabled={saving}
            onClick={save}
          >
            {saving ? 'Saving…' : 'Save schedule'}
          </button>
        </div>
      )}
    </div>
  )
}
