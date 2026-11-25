import * as Dialog from '@radix-ui/react-dialog'
import * as Switch from '@radix-ui/react-switch'
import { useState } from 'react'
import type { Routine } from '../../shared/assistant'
import { useAssistant, useAssistantState, usePortalContainer } from './context'
import { formatNextRun } from './format'
import { Icon } from './icons'
import { RoutineDialog } from './RoutineDialog'
import { selectRoutinePending } from './store'

const LAST_STATUS_LABELS: Record<NonNullable<Routine['lastStatus']>, string> = {
  ok: 'Last run ok',
  error: 'Last run failed',
  skipped: 'Last run skipped',
}

export function RoutineRow({ routine, now }: { routine: Routine; now: number }) {
  const { store } = useAssistant()
  const state = useAssistantState()
  const container = usePortalContainer()
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pending = selectRoutinePending(state, routine.id)
  const enabled = routine.enabled
  const schedule = routine.schedule

  const toggle = (next: boolean) => {
    if (pending) return
    setError(null)
    void store.setRoutineEnabled(routine.id, next).then((result) => {
      if (!result.ok) setError(result.error)
    })
  }

  const openSession = () => {
    setError(null)
    void store.openRoutineSession(routine.id).then((result) => {
      if (!result.ok) {
        setError(result.error)
        return
      }
      store.dispatch({ type: 'select-session', sessionKey: result.sessionKey })
    })
  }

  const runNow = () => {
    setConfirmOpen(false)
    setError(null)
    void store.runRoutine(routine.id).then((result) => {
      if (!result.ok) setError(result.error)
    })
  }

  const nextLabel = routine.enabled ? formatNextRun(routine.nextRunAt, now) : 'Paused'
  const statusLabel = routine.lastStatus ? LAST_STATUS_LABELS[routine.lastStatus] : 'No runs yet'

  return (
    <li
      className="routine-row"
      data-enabled={enabled ? 'true' : 'false'}
      data-pending={pending || undefined}
    >
      <div className="routine-row-main">
        <button type="button" className="routine-row-open" onClick={openSession}>
          <span className="routine-row-title">{routine.name}</span>
          <span className="routine-row-detail">
            <Icon name="clock" size={12} />
            <span>{schedule}</span>
            <span aria-hidden="true">·</span>
            <span>{nextLabel}</span>
            <span aria-hidden="true">·</span>
            <span data-status={routine.lastStatus ?? 'none'}>{statusLabel}</span>
          </span>
        </button>
        <div className="routine-row-actions">
          <button
            type="button"
            className="routine-run-button"
            aria-label={`Edit ${routine.name}`}
            onClick={() => {
              setError(null)
              setEditOpen(true)
            }}
          >
            Edit
          </button>
          {editOpen && routine.agentId && (
            <RoutineDialog
              agentId={routine.agentId}
              routine={routine}
              onClose={() => setEditOpen(false)}
            />
          )}
          <Dialog.Root open={confirmOpen} onOpenChange={setConfirmOpen}>
            <Dialog.Trigger asChild>
              <button
                type="button"
                className="routine-run-button"
                aria-label={`Run ${routine.name} now`}
              >
                Run now
              </button>
            </Dialog.Trigger>
            <Dialog.Portal container={container}>
              <Dialog.Overlay className="scrim" data-align="center" />
              <Dialog.Content className="routine-run-dialog">
                <Dialog.Title className="routine-run-dialog-title">
                  Run {routine.name} now?
                </Dialog.Title>
                <Dialog.Description className="routine-run-dialog-description">
                  Maru asks the Maru Server to start this routine now. Its card lands in the chat.
                </Dialog.Description>
                <div className="routine-run-dialog-actions">
                  <Dialog.Close asChild>
                    <button type="button" className="text-button">
                      Cancel
                    </button>
                  </Dialog.Close>
                  <button
                    type="button"
                    className="text-button"
                    data-variant="primary"
                    onClick={runNow}
                  >
                    Run now
                  </button>
                </div>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
          <Switch.Root
            className="switch"
            checked={enabled}
            disabled={pending}
            onCheckedChange={toggle}
            aria-label={`${routine.name} enabled`}
          >
            <Switch.Thumb className="switch-thumb" />
          </Switch.Root>
        </div>
      </div>
      {error && (
        <p className="routine-row-error" role="alert">
          {error}
        </p>
      )}
    </li>
  )
}
