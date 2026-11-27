import { useCallback, useEffect, useState } from 'react'
import type { UpdaterSnapshot } from '../../shared/updater'
import { useAssistantState } from './context'
import { Icon } from './icons'
import { t, useT } from '../i18n'
import { OptionalUpdateDialog } from './ReleaseUpdate'
import { assistantWorkRunning, installReadyUpdate } from './release-update'
import {
  fakeSidebarUpdate,
  nextSidebarUpdate,
  sidebarUpdateLabel,
  type SidebarUpdate,
} from './sidebar-update'
import './sidebar-update.css'
import { Hint } from './ui'

type HintSide = 'top' | 'right'

function fakeUpdate(): SidebarUpdate | null {
  return typeof window === 'undefined' ? null : fakeSidebarUpdate(window.location.search)
}

function useOfferedUpdate(fake: SidebarUpdate | null): SidebarUpdate | null {
  const [live, setLive] = useState<SidebarUpdate | null>(null)
  useEffect(() => {
    if (fake) return
    const api = window.maru?.updater
    if (!api) return
    let active = true
    let previous: SidebarUpdate | null = null
    const apply = (snapshot: UpdaterSnapshot) => {
      if (!active) return
      previous = nextSidebarUpdate(previous, snapshot)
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
  const translate = useT()
  const fake = fakeUpdate()
  const update = useOfferedUpdate(fake)
  const state = useAssistantState()
  const [busy, setBusy] = useState(false)
  const [warning, setWarning] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [dialog, setDialog] = useState(false)

  const go = useCallback(
    async (confirmed: boolean) => {
      setBusy(true)
      setDialog(false)
      setProblem(null)
      const api = window.maru?.updater
      if (fake || !api || !update) return
      try {
        if (update.target === 'server') {
          const outcome = await api.updateServer()
          setBusy(false)
          if (!outcome.ok) {
            setWarning(false)
            setProblem(outcome.message)
            setDialog(true)
          }
          return
        }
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
        setProblem(error instanceof Error ? error.message : t('sidebar.update.didNotStart'))
        setDialog(true)
        setBusy(false)
      }
    },
    [fake, state, update],
  )

  if (!update) return null

  return (
    <>
      <Hint label={sidebarUpdateLabel(update)} side={hintSide}>
        <button
          type="button"
          className="sidebar-footer-update"
          aria-label={translate('sidebar.update.update')}
          aria-busy={busy}
          disabled={busy}
          onClick={() => void go(false)}
        >
          {busy ? (
            <span className="spinner" aria-hidden="true" />
          ) : (
            <Icon name="cloudDownload" size={18} />
          )}
        </button>
      </Hint>
      {dialog ? (
        <OptionalUpdateDialog
          text={problem ?? translate('sidebar.update.newerReady')}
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
