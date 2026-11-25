import { useCallback, useEffect, useState } from 'react'
import {
  versionMismatch,
  versionMismatchText,
  type UpdaterApi,
  type UpdaterSnapshot,
  type VersionMismatch,
} from '../../shared/updater'

/** The banner's mismatch, or null while a forced update owns the screen. */
function shownMismatch(snapshot: UpdaterSnapshot | null): VersionMismatch | null {
  if (!snapshot || snapshot.gate.kind === 'forced') return null
  return versionMismatch(snapshot.currentVersion, snapshot.server)
}

/** Offers to bring the side that is behind to the other side's version (spec 0048). */
export function VersionMismatchNotice({ api = window.maru?.updater }: { api?: UpdaterApi }) {
  const [snapshot, setSnapshot] = useState<UpdaterSnapshot | null>(null)
  const [dismissed, setDismissed] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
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
  }, [api])

  const mismatch = shownMismatch(snapshot)
  const key = mismatch ? `${mismatch.app}/${mismatch.server}` : null

  const bringUp = useCallback(async () => {
    if (!api || !mismatch) return
    setBusy(true)
    setProblem(null)
    try {
      if (mismatch.behind === 'server') {
        const outcome = await api.updateServer()
        if (!outcome.ok) setProblem(outcome.message)
      } else {
        const next = await api.check()
        if (next.status.kind === 'error') setProblem(next.status.message)
      }
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'The update did not start.')
    } finally {
      setBusy(false)
    }
  }, [api, mismatch])

  if (!mismatch || key === dismissed) return null

  return (
    <div className="app-update-notice" role="status">
      <span>{problem ?? versionMismatchText(mismatch)}</span>
      <div className="app-update-notice-actions">
        <button
          type="button"
          className="text-button"
          data-variant="primary"
          disabled={busy}
          onClick={() => void bringUp()}
        >
          {mismatch.behind === 'server' ? 'Update Maru Server' : 'Update Maru'}
        </button>
        <button
          type="button"
          className="link-button"
          disabled={busy}
          onClick={() => setDismissed(key)}
        >
          Dismiss
        </button>
      </div>
    </div>
  )
}
