import * as Dialog from '@radix-ui/react-dialog'
import { useState } from 'react'
import type { Routine, RoutineScheduleInput } from '../../shared/assistant'
import {
  buildCronFromDraft,
  draftFromRoutine,
  routineAllowsMultipleTimes,
  WEEKDAY_CHIPS,
  type ClockTime,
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

function EditorFields({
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
  const [draft, setDraft] = useState(() => draftFromRoutine(routine.cronExpr, routine.tz))
  const [saving, setSaving] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const allowMultiple = routineAllowsMultipleTimes(routine.name, routine.cronExpr)

  const setOpen = (next: boolean) => {
    if (next) {
      setDraft(draftFromRoutine(routine.cronExpr, routine.tz))
      setLocalError(null)
    }
    onOpenChange(next)
  }

  const save = () => {
    const built = buildCronFromDraft(draft)
    if (!built.ok) {
      setLocalError(built.error)
      return
    }
    const input: RoutineScheduleInput = { days: draft.days, times: draft.times }
    setSaving(true)
    setLocalError(null)
    onSaved?.(built.schedule)
    void store.updateRoutineSchedule(routine.id, input).then((result) => {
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
            Pick the days and times. Maru saves a cron expression in {draft.tz}.
          </Dialog.Description>
          {!routine.cronExpr && (
            <p className="schedule-editor-note">
              This routine is not a simple cron job yet. Saving replaces its trigger with the days
              and times below.
            </p>
          )}
          <EditorFields
            draft={draft}
            allowMultiple={allowMultiple}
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
                Cancel
              </button>
            </Dialog.Close>
            <button
              type="button"
              className="text-button"
              data-variant="primary"
              disabled={saving}
              onClick={save}
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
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
  const [draft, setDraft] = useState(() => draftFromRoutine(routine.cronExpr, routine.tz))
  const [optimistic, setOptimistic] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const allowMultiple = routineAllowsMultipleTimes(routine.name, routine.cronExpr)
  const label = optimistic ?? routine.schedule

  const save = () => {
    const built = buildCronFromDraft(draft)
    if (!built.ok) {
      setError(built.error)
      return
    }
    setSaving(true)
    setError(null)
    setOptimistic(built.schedule)
    void store
      .updateRoutineSchedule(routine.id, { days: draft.days, times: draft.times })
      .then((result) => {
        setSaving(false)
        if (!result.ok) {
          setOptimistic(null)
          setError(result.error)
          onError?.(result.error)
          return
        }
        setOptimistic(null)
      })
  }

  return (
    <div className="briefing-schedule-card">
      <div className="briefing-schedule-card-header">
        <h5 className="briefing-schedule-card-title">{routine.name}</h5>
        <p className="briefing-schedule-card-label">{label}</p>
      </div>
      <EditorFields
        draft={draft}
        allowMultiple={allowMultiple}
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
    </div>
  )
}
