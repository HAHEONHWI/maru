import * as Dialog from '@radix-ui/react-dialog'
import * as RadioGroup from '@radix-ui/react-radio-group'
import { useId, useState } from 'react'
import type { Routine } from '../../shared/assistant'
import { routineEditorFor } from '../../shared/routine-schedule'
import { useAssistant, usePortalContainer } from './context'
import { ScheduleFields } from './ScheduleEditor'
import {
  buildScheduleInput,
  initialDraft,
  newRoutine,
  ROUTINE_KINDS,
  type RoutineKind,
  type ScheduleDraft,
} from './scheduleDraft'

function start(routine: Routine): ScheduleDraft {
  return initialDraft(routine, routineEditorFor(routine))
}

type Props = {
  agentId: string
  routine?: Routine
  onClose(): void
}

export function RoutineDialog({ agentId, routine, onClose }: Props) {
  const { store } = useAssistant()
  const container = usePortalContainer()
  const nameId = useId()
  const promptId = useId()
  const [kind, setKind] = useState<RoutineKind>('weekly')
  const [target, setTarget] = useState<Routine>(() => routine ?? newRoutine(agentId, 'weekly'))
  const [name, setName] = useState(routine?.name ?? '')
  const [prompt, setPrompt] = useState(routine?.prompt ?? '')
  const [draft, setDraft] = useState(() => start(target))
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const editor = routineEditorFor(target)

  const pickKind = (next: RoutineKind) => {
    const fresh = newRoutine(agentId, next)
    setKind(next)
    setTarget(fresh)
    setDraft(start(fresh))
    setError(null)
  }

  const finish = (result: { ok: true } | { ok: false; error: string }) => {
    setSaving(false)
    if (result.ok) onClose()
    else setError(result.error)
  }

  const save = () => {
    const trimmedName = name.trim()
    const trimmedPrompt = prompt.trim()
    if (!trimmedName) return setError('Give the routine a name.')
    if (!trimmedPrompt) return setError('Write what the bot should do on each run.')
    const built = buildScheduleInput(target, editor, draft, Date.now())
    if (!built.ok) return setError(built.error)
    setSaving(true)
    setError(null)
    const fields = { name: trimmedName, prompt: trimmedPrompt, schedule: built.input }
    void (
      routine
        ? store.editRoutine({ id: routine.id, ...fields })
        : store.createRoutine({ agentId, ...fields })
    ).then(finish)
  }

  const remove = () => {
    if (!routine) return
    setSaving(true)
    setError(null)
    void store.deleteRoutine(routine.id).then(finish)
  }

  return (
    <Dialog.Root open onOpenChange={(open) => !open && !saving && onClose()}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="scrim" data-align="center" />
        <Dialog.Content className="schedule-editor-dialog routine-dialog">
          <Dialog.Title className="schedule-editor-dialog-title">
            {routine ? `Edit ${routine.name}` : 'New routine'}
          </Dialog.Title>
          <Dialog.Description className="schedule-editor-dialog-description">
            The bot runs the prompt on this schedule and posts a card in its chat.
          </Dialog.Description>
          <div className="routine-dialog-fields">
            <label className="edit-agent-field" htmlFor={nameId}>
              <span className="edit-agent-label">Name</span>
              <input
                id={nameId}
                className="edit-agent-input"
                value={name}
                maxLength={200}
                disabled={saving}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label className="edit-agent-field" htmlFor={promptId}>
              <span className="edit-agent-label">Prompt</span>
              <textarea
                id={promptId}
                className="edit-agent-input routine-dialog-prompt"
                rows={4}
                value={prompt}
                disabled={saving}
                onChange={(event) => setPrompt(event.target.value)}
              />
            </label>
            {!routine && (
              <RadioGroup.Root
                className="segmented"
                aria-label="Schedule kind"
                orientation="horizontal"
                value={kind}
                disabled={saving}
                onValueChange={(value) => {
                  const next = ROUTINE_KINDS.find((candidate) => candidate.id === value)
                  if (next) pickKind(next.id)
                }}
              >
                {ROUTINE_KINDS.map((candidate) => (
                  <RadioGroup.Item key={candidate.id} value={candidate.id} className="segment">
                    {candidate.label}
                  </RadioGroup.Item>
                ))}
              </RadioGroup.Root>
            )}
            <ScheduleFields
              routine={target}
              editor={editor}
              draft={draft}
              disabled={saving}
              onChange={(next) => {
                setDraft(next)
                setError(null)
              }}
            />
          </div>
          {error && (
            <p className="schedule-editor-error" role="alert">
              {error}
            </p>
          )}
          {confirmDelete ? (
            <div className="schedule-editor-dialog-actions">
              <p className="routine-dialog-confirm">Delete {routine?.name}? Its past cards stay.</p>
              <button
                type="button"
                className="text-button"
                disabled={saving}
                onClick={() => setConfirmDelete(false)}
              >
                Keep
              </button>
              <button
                type="button"
                className="text-button"
                data-variant="danger"
                disabled={saving}
                onClick={remove}
              >
                Delete routine
              </button>
            </div>
          ) : (
            <div className="schedule-editor-dialog-actions">
              {routine && (
                <button
                  type="button"
                  className="text-button routine-dialog-delete"
                  data-variant="danger"
                  disabled={saving}
                  onClick={() => setConfirmDelete(true)}
                >
                  Delete
                </button>
              )}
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
                {saving ? 'Saving…' : routine ? 'Save' : 'Create routine'}
              </button>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
