import { useId } from 'react'
import type { RunId, RunState } from '../../shared/runs'
import { formatAgo, formatDuration, runDetail, runElapsed, STATE_LABEL } from './format'
import { useNow, useRuns } from './useRuns'

export function RunStateDot({ state }: { state: RunState }) {
  return <span className="runs-state-dot" data-state={state} aria-hidden="true" />
}

export function RunsSection({
  onOpen,
  selectedId,
}: {
  onOpen?: (id: RunId) => void
  selectedId?: RunId | null
}) {
  const { runs, error } = useRuns()
  const now = useNow(1000)
  const headingId = useId()

  return (
    <section className="runs-section" aria-labelledby={headingId}>
      <h2 id={headingId} className="runs-section-title">
        Background runs
      </h2>
      {error && (
        <p className="runs-note" role="status">
          Could not read the runs folder. Retrying.
        </p>
      )}
      {runs === null ? (
        <p className="runs-note">Loading runs…</p>
      ) : runs.length === 0 ? (
        <p className="runs-note">No background runs yet.</p>
      ) : (
        <ul className="runs-list">
          {runs.map((run) => {
            const elapsed = runElapsed(run, now)
            const detail = runDetail(run)
            return (
              <li key={run.id}>
                <button
                  type="button"
                  className="runs-row"
                  aria-current={run.id === selectedId ? 'true' : undefined}
                  onClick={() => onOpen?.(run.id)}
                >
                  <span className="runs-row-head">
                    <RunStateDot state={run.state} />
                    <span className="runs-row-name">{run.name}</span>
                    {elapsed !== null && (
                      <span className="runs-row-elapsed">{formatDuration(elapsed)}</span>
                    )}
                  </span>
                  <span className="runs-row-meta">
                    {STATE_LABEL[run.state]}
                    {run.lastActivityAt !== null && ` · ${formatAgo(run.lastActivityAt, now)}`}
                  </span>
                  {detail && <span className="runs-row-detail">{detail}</span>}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
