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
import { WorkspaceRecommendations } from './WorkspaceRecommendations'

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
function LocationProblems({ locations }: { locations: readonly LocationListing[] }) {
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
  onOpen,
}: {
  run: LocatedRun
  location: string
  now: number
  onOpen?: (key: SessionKey) => void
}) {
  const elapsed = runElapsed(run, now)
  const detail = runDetail(run)
  return (
    <li>
      <button type="button" className="runs-row" onClick={() => onOpen?.(run.key)}>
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

function RunsList({ onOpen }: { onOpen?: (key: SessionKey) => void }) {
  const { listing, error } = useRuns()
  const now = useNow(1000)
  const runs = listing?.runs ?? null
  const anyProblem = listing?.locations.some((location) => location.problem) ?? false
  return (
    <>
      {listing && <LocationProblems locations={listing.locations} />}
      {error && (
        <p className="runs-note" role="status">
          Could not read the runs. Retrying.
        </p>
      )}
      {runs === null ? (
        <p className="runs-note">Loading runs…</p>
      ) : runs.length === 0 ? (
        <>
          {!anyProblem && <p className="runs-note">No runs yet.</p>}
          <WorkspaceRecommendations title="Add a machine" />
        </>
      ) : (
        <ul className="runs-list">
          {runs.map((run) => (
            <RunRow
              key={run.key}
              run={run}
              location={locationLabel(listing?.locations, run.location)}
              now={now}
              onOpen={onOpen}
            />
          ))}
        </ul>
      )}
    </>
  )
}

export function RunsSection({ onOpen }: { onOpen?: (key: SessionKey) => void }) {
  const headingId = useId()
  return (
    <section className="runs-section" aria-labelledby={headingId}>
      <h2 id={headingId} className="runs-section-title">
        Runs
      </h2>
      <RunsList onOpen={onOpen} />
    </section>
  )
}
