import * as Dialog from '@radix-ui/react-dialog'
import { useCallback, useEffect, useState } from 'react'
import {
  hasActiveAgentWork,
  restartWithActiveWorkMessage,
  updateReadyNotice,
  type UpdaterSnapshot,
} from '../../shared/updater'
import { useAssistantState, usePortalContainer } from './context'
import { Icon } from './icons'

async function probeActiveWork(assistantRunning: boolean): Promise<boolean> {
  let workspaceRunsRunning = false
  try {
    const listing = await window.maru?.runs.list()
    workspaceRunsRunning = Boolean(listing?.runs.some((run) => run.state === 'running'))
  } catch {
    workspaceRunsRunning = false
  }
  return hasActiveAgentWork({ assistantRunsRunning: assistantRunning, workspaceRunsRunning })
}

export function UpdateNotice() {
  const state = useAssistantState()
  const [snapshot, setSnapshot] = useState<UpdaterSnapshot | null>(null)
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const container = usePortalContainer()

  useEffect(() => {
    const api = window.maru?.updater
    if (!api) return
    let live = true
    void api.get().then((value) => {
      if (live) setSnapshot(value)
    })
    const stop = api.onChange((value) => {
      if (live) setSnapshot(value)
    })
    return () => {
      live = false
      stop()
    }
  }, [])

  const readyVersion = snapshot?.status.kind === 'ready' ? snapshot.status.version : null
  const notice =
    readyVersion && readyVersion !== dismissedVersion && snapshot
      ? updateReadyNotice(snapshot.status)
      : null

  const assistantRunning =
    Object.values(state.runs).some((run) => run.state === 'running') ||
    Object.values(state.subagents).some((subagent) => subagent.state === 'running') ||
    state.index.sessions.some((session) => session.running)

  const restart = useCallback(async () => {
    if (!window.maru?.updater) return
    setBusy(true)
    setProblem(null)
    try {
      const outcome = await window.maru.updater.restartToUpdate()
      if (!outcome.ok) {
        setProblem(outcome.message)
        setConfirmOpen(false)
        setBusy(false)
      }
    } catch {
      setBusy(false)
    }
  }, [])

  const onRestartClick = useCallback(async () => {
    setBusy(true)
    try {
      const active = await probeActiveWork(assistantRunning)
      if (active) {
        setConfirmOpen(true)
        setBusy(false)
        return
      }
      await restart()
    } catch {
      setBusy(false)
    }
  }, [assistantRunning, restart])

  if (!notice) return null

  return (
    <>
      <div className="app-update-notice" role="status">
        <span>{problem ?? notice}</span>
        <div className="app-update-notice-actions">
          <button
            type="button"
            className="text-button"
            data-variant="primary"
            disabled={busy}
            onClick={() => void onRestartClick()}
          >
            Restart
          </button>
          <button
            type="button"
            className="link-button"
            disabled={busy}
            onClick={() => setDismissedVersion(readyVersion)}
          >
            Dismiss
          </button>
        </div>
      </div>
      <Dialog.Root open={confirmOpen} onOpenChange={(open) => !open && setConfirmOpen(false)}>
        <Dialog.Portal container={container}>
          <Dialog.Overlay className="scrim" data-align="center">
            <Dialog.Content className="confirm-dialog" role="alertdialog">
              <Dialog.Title className="confirm-dialog-title">
                <Icon name="alert" size={16} />
                Restart to update?
              </Dialog.Title>
              <Dialog.Description className="confirm-dialog-description">
                {restartWithActiveWorkMessage()}
              </Dialog.Description>
              <div className="confirm-dialog-actions">
                <Dialog.Close asChild>
                  <button type="button" className="text-button">
                    Cancel
                  </button>
                </Dialog.Close>
                <button
                  type="button"
                  className="text-button"
                  data-variant="danger"
                  disabled={busy}
                  onClick={() => void restart()}
                >
                  Restart anyway
                </button>
              </div>
            </Dialog.Content>
          </Dialog.Overlay>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  )
}
