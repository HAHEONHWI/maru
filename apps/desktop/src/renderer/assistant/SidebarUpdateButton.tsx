import { useCallback, useEffect, useState } from 'react'
import type { UpdaterSnapshot } from '../../shared/updater'
import { useAssistantState } from './context'
import { Icon } from './icons'
import { OptionalUpdateDialog } from './ReleaseUpdate'
import { assistantWorkRunning, installReadyUpdate } from './release-update'
import { fakeSidebarUpdateVersion, nextSidebarUpdateVersion } from './sidebar-update'
import './sidebar-update.css'
import { Hint } from './ui'

type HintSide = 'top' | 'right'

function useOfferedVersion(): string | null {
  const fake =
    typeof window === 'undefined' ? null : fakeSidebarUpdateVersion(window.location.search)
  const [live, setLive] = useState<string | null>(null)
  useEffect(() => {
    if (fake) return
    const api = window.maru?.updater
    if (!api) return
    let active = true
    let previous: string | null = null
    const apply = (snapshot: UpdaterSnapshot) => {
      if (!active) return
      previous = nextSidebarUpdateVersion(previous, snapshot)
      setLive(previous)
    }
    void api.get().then(apply)
    const stop = api.onChange(apply)
    return () => {
      active = false
      stop()
    }
  }, [fake])
  return fake ?? live
}

async function workspaceRunning(): Promise<boolean> {
  try {
    const list = window.maru?.runs?.list
    if (!list) return false
    const listing = await list()
    return Boolean(listing?.runs.some((run) => run.state === 'running'))
  } catch {
    return false
  }
}

export function SidebarUpdateButton({ hintSide = 'top' }: { hintSide?: HintSide }) {
  const version = useOfferedVersion()
  const state = useAssistantState()
  const [busy, setBusy] = useState(false)
  const [warning, setWarning] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [dialog, setDialog] = useState(false)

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
          setDialog(true)
          setBusy(false)
          return
        }
        if (result.kind === 'failed') {
          setWarning(false)
          setProblem(result.message)
          setDialog(true)
          setBusy(false)
          return
        }
      } catch (error) {
        setWarning(false)
        setProblem(error instanceof Error ? error.message : 'The update did not start.')
        setDialog(true)
        setBusy(false)
      }
    },
    [state],
  )

  if (!version) return null

  return (
    <>
      <Hint label={version} side={hintSide}>
        <button
          type="button"
          className="sidebar-footer-update"
          aria-label="Update"
          disabled={busy}
          onClick={() => void go(false)}
        >
          <Icon name="cloudDownload" size={18} />
        </button>
      </Hint>
      {dialog ? (
        <OptionalUpdateDialog
          text={problem ?? 'A newer version of Maru is ready.'}
          open
          busy={busy}
          warning={warning}
          problem={null}
          onLater={() => {
            setDialog(false)
            setWarning(false)
            setProblem(null)
            setBusy(false)
          }}
          onRestart={() => void go(true)}
        />
      ) : null}
    </>
  )
}
