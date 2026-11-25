import * as Dialog from '@radix-ui/react-dialog'
import { useCallback, useEffect, useState } from 'react'
import {
  restartWithActiveWorkMessage,
  type UpdateGate,
  type UpdaterSnapshot,
} from '../../shared/updater'
import type { AssistantState } from './store'
import { useAssistantState, usePortalContainer } from './context'
import { Icon } from './icons'
import './release-update.css'
import { assistantWorkRunning, installReadyUpdate, releaseText } from './release-update'

function shownGate(snapshot: { readonly gate?: UpdateGate } | null): UpdateGate {
  if (!snapshot?.gate) return { kind: 'hidden' }
  return snapshot.gate
}

function useUpdateGate(): UpdateGate {
  const [gate, setGate] = useState<UpdateGate>({ kind: 'hidden' })
  useEffect(() => {
    const api = window.maru?.updater
    if (!api) return
    let live = true
    const apply = (snapshot: UpdaterSnapshot) => {
      if (live) setGate(shownGate(snapshot))
    }
    void api.get().then(apply)
    const stop = api.onChange(apply)
    return () => {
      live = false
      stop()
    }
  }, [])
  return gate
}

async function workspaceRunning(): Promise<boolean> {
  try {
    const listing = await window.maru?.runs.list()
    return Boolean(listing?.runs.some((run) => run.state === 'running'))
  } catch {
    return false
  }
}

function useReleaseInstall(state: AssistantState) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [warning, setWarning] = useState(false)

  const go = useCallback(
    async (confirmed: boolean) => {
      const api = window.maru?.updater
      if (!api) return
      setBusy(true)
      setProblem(null)
      try {
        const result = await installReadyUpdate({
          get: () => api.get(),
          check: () => api.check(),
          restart: () => api.restartToUpdate(),
          onChange: (listener) => api.onChange(listener),
          assistantRunning: assistantWorkRunning(state),
          workspaceRunning,
          confirmed,
        })
        if (result.kind === 'confirm') {
          setWarning(true)
          setBusy(false)
          return
        }
        if (result.kind === 'failed') {
          setProblem(result.message)
          setBusy(false)
        }
      } catch (error) {
        setProblem(error instanceof Error ? error.message : 'The update did not start.')
        setBusy(false)
      }
    },
    [state],
  )

  return { busy, problem, warning, go }
}

export function UpdateAffordance({ onOpen }: { onOpen(): void }) {
  return (
    <button type="button" className="sidebar-update" aria-label="Update" onClick={onOpen}>
      <Icon name="cloudDownload" size={14} />
    </button>
  )
}

export function ForcedUpdateScreen({
  text,
  problem,
  busy,
  label,
  onUpdate,
}: {
  text: string
  problem: string | null
  busy: boolean
  label: string
  onUpdate(): void
}) {
  return (
    <div className="forced-update" role="alertdialog" aria-labelledby="forced-update-title">
      <h2 id="forced-update-title" className="sr-only">
        Update Maru
      </h2>
      <p className="forced-update-text">{text}</p>
      {problem ? <p className="forced-update-problem">{problem}</p> : null}
      <button
        type="button"
        className="text-button"
        data-variant="primary"
        disabled={busy}
        onClick={onUpdate}
      >
        {label}
      </button>
    </div>
  )
}

export function OptionalUpdateDialog({
  text,
  open,
  busy,
  warning,
  problem,
  onLater,
  onRestart,
}: {
  text: string
  open: boolean
  busy: boolean
  warning: boolean
  problem: string | null
  onLater(): void
  onRestart(): void
}) {
  const container = usePortalContainer()
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onLater()}>
      <Dialog.Portal container={container}>
        <Dialog.Overlay className="scrim" data-align="center">
          <Dialog.Content className="confirm-dialog" role="alertdialog">
            <Dialog.Title className="confirm-dialog-title">Restart to update</Dialog.Title>
            <Dialog.Description className="confirm-dialog-description">
              {warning ? restartWithActiveWorkMessage() : text}
            </Dialog.Description>
            {problem ? <p className="forced-update-problem">{problem}</p> : null}
            <div className="confirm-dialog-actions">
              <button type="button" className="text-button" disabled={busy} onClick={onLater}>
                Later
              </button>
              <button
                type="button"
                className="text-button"
                data-variant="primary"
                disabled={busy}
                onClick={onRestart}
              >
                {warning ? 'Restart anyway' : 'Restart to update'}
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function ForcedController({ text }: { text: string }) {
  const state = useAssistantState()
  const install = useReleaseInstall(state)
  return (
    <ForcedUpdateScreen
      text={releaseText(text, 'Update Maru to continue.')}
      problem={install.warning ? restartWithActiveWorkMessage() : install.problem}
      busy={install.busy}
      label={install.warning ? 'Restart anyway' : 'Update'}
      onUpdate={() => void install.go(install.warning)}
    />
  )
}

function OptionalController({ text, onLater }: { text: string; onLater(): void }) {
  const state = useAssistantState()
  const install = useReleaseInstall(state)
  return (
    <OptionalUpdateDialog
      text={releaseText(text, 'A newer version of Maru is ready.')}
      open
      busy={install.busy}
      warning={install.warning}
      problem={install.problem}
      onLater={onLater}
      onRestart={() => void install.go(install.warning)}
    />
  )
}

export function SidebarReleaseButton() {
  const gate = useUpdateGate()
  const [open, setOpen] = useState(false)
  if (gate.kind !== 'optional') return null
  return (
    <>
      <UpdateAffordance onOpen={() => setOpen(true)} />
      {open ? <OptionalController text={gate.text} onLater={() => setOpen(false)} /> : null}
    </>
  )
}

export function ReleaseUpdate() {
  const gate = useUpdateGate()
  if (gate.kind !== 'forced') return null
  return <ForcedController text={gate.text} />
}
