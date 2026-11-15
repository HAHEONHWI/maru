import * as Dialog from '@radix-ui/react-dialog'
import { useEffect, useState } from 'react'
import type { Routine, RoutineScheduleInput } from '../../shared/assistant'
import {
  buildCronFromDraft,
  draftFromRoutine,
  parseTimeInput,
  routineAllowsMultipleTimes,
  timeInputValue,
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
  const setTime = (index: number, value: string) => {
    const parsed = parseTimeInput(value)
    if (!parsed) return
    const times = draft.times.map((time, i) => (i === index ? parsed : time))
    onChange({ ...draft, times })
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
          <li key={`${index}-${timeInputValue(time)}`} className="schedule-time-row">
            <input
              type="time"
              className="schedule-time-input"
              aria-label={draft.times.length > 1 ? `Time ${index + 1}` : 'Time'}
              value={timeInputValue(time)}
              disabled={disabled}
              onChange={(event) => setTime(index, event.target.value)}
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

  useEffect(() => {
    if (open) {
      setDraft(draftFromRoutine(routine.cronExpr, routine.tz))
      setLocalError(null)
    }
  }, [open, routine.cronExpr, routine.tz])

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
    <Dialog.Root open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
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

/** Inline editor for Settings → Briefings. */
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

  useEffect(() => {
    if (saving) return
    setDraft(draftFromRoutine(routine.cronExpr, routine.tz))
  }, [routine.cronExpr, routine.tz, saving])

  const save = () => {
    const built = buildCronFromDraft(draft)
    if (!built.ok) {
      setError(built.error)
      return
    }
    setSaving(true)
    setError(null)
    setOptimistic(built.schedule)
    void store.updateRoutineSchedule(routine.id, { days: draft.days, times: draft.times }).then(
      (result) => {
        setSaving(false)
        if (!result.ok) {
          setOptimistic(null)
          setError(result.error)
          onError?.(result.error)
          return
        }
        setOptimistic(null)
      },
    )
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
      {error && <p className="schedule-editor-error">{error}</p>}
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
