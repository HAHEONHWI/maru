import { useId } from 'react'
import type { RunEngine, RunId, RunState, RunSummary } from '../../shared/runs'
import {
  ENGINE_LABEL,
  formatAgo,
  formatDuration,
  runDetail,
  runElapsed,
  STATE_LABEL,
} from './format'
import { useNow, useRuns } from './useRuns'

export function RunStateDot({ state }: { state: RunState }) {
  return <span className="runs-state-dot" data-state={state} aria-hidden="true" />
}

export function EngineBadge({ engine }: { engine: RunEngine | null }) {
  if (!engine) return null
  return (
    <span className="runs-engine" data-engine={engine}>
      {ENGINE_LABEL[engine]}
    </span>
  )
}

function RunRow({
  run,
  now,
  selected,
  onOpen,
}: {
  run: RunSummary
  now: number
  selected: boolean
  onOpen?: (id: RunId) => void
}) {
  const elapsed = runElapsed(run, now)
  const detail = runDetail(run)
  return (
    <li>
      <button
        type="button"
        className="runs-row"
        aria-current={selected ? 'true' : undefined}
        onClick={() => onOpen?.(run.id)}
      >
        <span className="runs-row-head">
          <RunStateDot state={run.state} />
          <span className="runs-row-name">{run.name}</span>
          {elapsed !== null && (
            <span className="runs-row-elapsed" aria-hidden="true">
              {formatDuration(elapsed)}
            </span>
          )}
        </span>
        <span className="runs-row-meta">
          {STATE_LABEL[run.state]}
          {run.lastActivityAt !== null && ` · ${formatAgo(run.lastActivityAt, now)}`}
          <EngineBadge engine={run.engine} />
        </span>
        {detail && <span className="runs-row-detail">{detail}</span>}
      </button>
    </li>
  )
}

/** Running runs first, then the rest newest first, as the main process sorted them. */
function byActivity(runs: readonly RunSummary[]): RunSummary[] {
  return [...runs].sort((a, b) => Number(b.state === 'running') - Number(a.state === 'running'))
}

export function RunsList({
  onOpen,
  selectedId,
  limit,
}: {
  onOpen?: (id: RunId) => void
  selectedId?: RunId | null
  limit?: number
}) {
  const { runs, source, problem, error } = useRuns()
  const now = useNow(1000)
  const shown = runs && (limit === undefined ? runs : byActivity(runs).slice(0, limit))
  return (
    <>
      {source && (
        <p className="runs-source">
          {source.kind === 'ssh' ? `On ${source.label} over ssh` : 'On this computer'}
        </p>
      )}
      {problem && (
        <p className="runs-problem" role="alert">
          {problem}
        </p>
      )}
      {error && (
        <p className="runs-note" role="status">
          Could not read the runs. Retrying.
        </p>
      )}
      {shown === null ? (
        <p className="runs-note">Loading runs…</p>
      ) : shown.length === 0 ? (
        !problem && <p className="runs-note">No background runs yet.</p>
      ) : (
        <ul className="runs-list">
          {shown.map((run) => (
            <RunRow
              key={run.id}
              run={run}
              now={now}
              selected={run.id === selectedId}
              onOpen={onOpen}
            />
          ))}
        </ul>
      )}
    </>
  )
}

export function RunsSection({
  onOpen,
  selectedId,
}: {
  onOpen?: (id: RunId) => void
  selectedId?: RunId | null
}) {
  const headingId = useId()
  return (
    <section className="runs-section" aria-labelledby={headingId}>
      <h2 id={headingId} className="runs-section-title">
        Background runs
      </h2>
      <RunsList onOpen={onOpen} selectedId={selectedId} />
    </section>
  )
}
