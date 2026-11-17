import { useState } from 'react'
import type { WorkerView } from '@chaeyn/maru-jobs'
import { formatDuration } from './format'
import { useAssistant } from './context'
import { IconButton } from './ui'

function hasCap(worker: WorkerView, cap: WorkerView['capabilities'][number]): boolean {
  return worker.capabilities.includes(cap)
}

/** Aside-like second column: live Worker detail + kind-aware controls. */
export function WorkerPane({
  worker,
  agentId,
  now,
  onClose,
  onExpand,
}: {
  worker: WorkerView
  agentId: string
  now: number
  onClose(): void
  onExpand?(): void
}) {
  const { workers, jobs } = useAssistant()
  const api = workers ?? jobs
  const [steerText, setSteerText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const elapsed = formatDuration(Math.max(0, now - Date.parse(worker.startedAt)))
  const openUrl = worker.links?.url ?? worker.links?.prUrl

  const run = async (action: () => Promise<{ ok: true } | { ok: false; error: string }>) => {
    if (!api || busy) return
    setBusy(true)
    setError(null)
    setNotice(null)
    const result = await action()
    setBusy(false)
    if (!result.ok) setError(result.error)
  }

  return (
    <aside className="worker-pane" aria-label={`Worker ${worker.title}`}>
      <header className="worker-pane-header">
        <div>
          <p className="worker-pane-kicker">Worker</p>
          <h2 className="worker-pane-title">{worker.title}</h2>
          <p className="worker-pane-meta">
            {worker.where.label} · {worker.kind} · {worker.status} · {elapsed}
          </p>
        </div>
        <div className="worker-pane-header-actions">
          {onExpand ? (
            <IconButton label="Full screen" icon="maximize" iconSize={16} onClick={onExpand} />
          ) : null}
          <IconButton label="Close worker pane" icon="close" iconSize={16} onClick={onClose} />
        </div>
      </header>

      <section className="worker-pane-body">
        <p className="worker-pane-progress">{worker.progress ?? 'No progress yet.'}</p>
        {worker.links?.logPath ? (
          <p className="worker-pane-log">Log: {worker.links.logPath}</p>
        ) : null}
        {notice ? <p className="worker-pane-notice">{notice}</p> : null}
        {error ? <p className="worker-pane-error">{error}</p> : null}
      </section>

      <footer className="worker-pane-controls">
        {hasCap(worker, 'steer') ? (
          <form
            className="worker-pane-steer"
            onSubmit={(event) => {
              event.preventDefault()
              const text = steerText.trim()
              if (!text || !api) return
              void run(async () => {
                const result = await api.steer({ agentId, workerId: worker.id, text })
                if (result.ok) setSteerText('')
                return result
              })
            }}
          >
            <input
              value={steerText}
              onChange={(event) => setSteerText(event.target.value)}
              placeholder="Message / steer…"
              aria-label="Steer worker"
              disabled={busy}
            />
            <button type="submit" className="link-button" disabled={busy || !steerText.trim()}>
              Send
            </button>
          </form>
        ) : null}

        <div className="worker-pane-actions">
          {hasCap(worker, 'takeControl') ? (
            <button
              type="button"
              className="link-button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  if (!api) return { ok: false as const, error: 'Workers API unavailable.' }
                  const result = await api.takeControl({ agentId, workerId: worker.id })
                  if (result.ok) {
                    setNotice('Take control ready — open the matching run terminal to attach.')
                  }
                  return result
                })
              }
            >
              Take control
            </button>
          ) : null}
          {hasCap(worker, 'release') ? (
            <button
              type="button"
              className="link-button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  if (!api) return { ok: false as const, error: 'Workers API unavailable.' }
                  return api.release({ agentId, workerId: worker.id })
                })
              }
            >
              Release
            </button>
          ) : null}
          {hasCap(worker, 'stop') ? (
            <button
              type="button"
              className="link-button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  if (!api) return { ok: false as const, error: 'Workers API unavailable.' }
                  return api.stop({ agentId, workerId: worker.id })
                })
              }
            >
              Stop
            </button>
          ) : null}
          {hasCap(worker, 'open') && openUrl ? (
            <a className="link-button" href={openUrl} target="_blank" rel="noreferrer">
              Open
            </a>
          ) : null}
        </div>
      </footer>
    </aside>
  )
}
