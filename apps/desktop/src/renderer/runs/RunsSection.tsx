import { useId } from 'react'
import type {
  LocatedRun,
  LocationListing,
  RunEngine,
  RunState,
  SessionKey,
} from '../../shared/runs'
import {
  ENGINE_LABEL,
  formatAgo,
  formatDuration,
  locationLabel,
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
    <span className="runs-badge" data-engine={engine}>
      {ENGINE_LABEL[engine]}
    </span>
  )
}

export function LocationBadge({ label }: { label: string }) {
  return <span className="runs-badge runs-location">{label}</span>
}

/** Only locations that could not be read, so a healthy setup stays quiet. */
export function LocationProblems({ locations }: { locations: readonly LocationListing[] }) {
  return locations
    .filter((location) => location.problem)
    .map((location) => (
      <p key={location.id} className="runs-problem" role="alert">
        {location.label}: {location.problem}
      </p>
    ))
}

function RunRow({
  run,
  location,
  now,
  selected,
  onOpen,
}: {
  run: LocatedRun
  location: string
  now: number
  selected: boolean
  onOpen?: (key: SessionKey) => void
}) {
  const elapsed = runElapsed(run, now)
  const detail = runDetail(run)
  return (
    <li>
      <button
        type="button"
        className="runs-row"
        aria-current={selected ? 'true' : undefined}
        onClick={() => onOpen?.(run.key)}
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
          <span className="runs-badges">
            <EngineBadge engine={run.engine} />
            <LocationBadge label={location} />
          </span>
        </span>
        {detail && <span className="runs-row-detail">{detail}</span>}
      </button>
    </li>
  )
}

/** Running runs first, then the rest newest first, as the main process sorted them. */
function byActivity(runs: readonly LocatedRun[]): LocatedRun[] {
  return [...runs].sort((a, b) => Number(b.state === 'running') - Number(a.state === 'running'))
}

export function RunsList({
  onOpen,
  selectedKey,
  limit,
}: {
  onOpen?: (key: SessionKey) => void
  selectedKey?: SessionKey | null
  limit?: number
}) {
  const { listing, error } = useRuns()
  const now = useNow(1000)
  const runs = listing?.runs ?? null
  const shown = runs && (limit === undefined ? runs : byActivity(runs).slice(0, limit))
  const anyProblem = listing?.locations.some((location) => location.problem) ?? false
  return (
    <>
      {listing && <LocationProblems locations={listing.locations} />}
      {error && (
        <p className="runs-note" role="status">
          Could not read the runs. Retrying.
        </p>
      )}
      {shown === null ? (
        <p className="runs-note">Loading runs…</p>
      ) : shown.length === 0 ? (
        !anyProblem && <p className="runs-note">No background runs yet.</p>
      ) : (
        <ul className="runs-list">
          {shown.map((run) => (
            <RunRow
              key={run.key}
              run={run}
              location={locationLabel(listing?.locations, run.location)}
              now={now}
              selected={run.key === selectedKey}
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
  selectedKey,
}: {
  onOpen?: (key: SessionKey) => void
  selectedKey?: SessionKey | null
}) {
  const headingId = useId()
  return (
    <section className="runs-section" aria-labelledby={headingId}>
      <h2 id={headingId} className="runs-section-title">
        Background runs
      </h2>
      <RunsList onOpen={onOpen} selectedKey={selectedKey} />
    </section>
  )
}
