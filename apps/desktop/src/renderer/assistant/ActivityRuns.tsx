import { useState, type ReactNode } from 'react'
import type { Agent, Run, Session } from '../../shared/assistant'
import type { LocatedRun, SessionKey } from '../../shared/runs'
import {
  formatAgo as formatRunAgo,
  formatDuration as formatRunDuration,
  locationLabel,
  runDetail,
  runElapsed,
  STATE_LABEL,
} from '../runs/format'
import { EngineBadge, LocationBadge, LocationProblems, RunStateDot } from '../runs/RunsSection'
import { useNow as useRunsNow, useRuns } from '../runs/useRuns'
import { openSessionInPane } from '../workspace/workspaceStore'
import {
  activityRunsVisible,
  buildActivityItems,
  type ActivityFilter,
  type ActivityRunItem,
} from './activityList'
import { formatAgo, formatDuration, RUN_STATE_LABELS } from './format'
import { Icon } from './icons'

const ACTIVITY_LIMIT = 6

function ChatRunRow({
  item,
  now,
  onOpen,
}: {
  item: Extract<ActivityRunItem, { kind: 'chat' }>
  now: number
  onOpen: (sessionKey: string) => void
}) {
  const { run, botName, title } = item
  const elapsed = (run.endedAt ?? now) - run.startedAt
  const detail =
    run.state === 'running'
      ? (run.progress ?? 'Working…')
      : (run.error ??
        `${formatAgo(run.endedAt ?? run.startedAt, now)} · took ${formatDuration(elapsed)}`)
  return (
    <li>
      <button
        type="button"
        className="runs-row activity-run-row"
        data-kind="chat"
        data-state={run.state}
        onClick={() => onOpen(run.sessionKey)}
      >
        <span className="runs-row-head">
          <span className="run-state-dot" aria-hidden="true" />
          <span className="runs-row-name">{title}</span>
          <span className="runs-row-elapsed" aria-hidden="true">
            {run.state === 'running' ? formatDuration(elapsed) : RUN_STATE_LABELS[run.state]}
          </span>
        </span>
        <span className="runs-row-meta">
          <span>{botName}</span>
          <span aria-hidden="true">·</span>
          <span>{detail}</span>
        </span>
      </button>
    </li>
  )
}

function BackgroundRunRow({
  item,
  now,
  onOpen,
}: {
  item: Extract<ActivityRunItem, { kind: 'background' }>
  now: number
  onOpen: (key: SessionKey) => void
}) {
  const { run, locationLabel: location, botName } = item
  const elapsed = runElapsed(run, now)
  const detail = runDetail(run)
  return (
    <li>
      <button
        type="button"
        className="runs-row activity-run-row"
        data-kind="background"
        data-state={run.state}
        aria-label={`${run.name}, background run`}
        onClick={() => onOpen(run.key)}
      >
        <span className="runs-row-head">
          <RunStateDot state={run.state} />
          <span className="runs-row-name">{run.name}</span>
          {elapsed !== null && (
            <span className="runs-row-elapsed" aria-hidden="true">
              {formatRunDuration(elapsed)}
            </span>
          )}
        </span>
        <span className="runs-row-meta">
          {botName && (
            <>
              <span>{botName}</span>
              <span aria-hidden="true">·</span>
            </>
          )}
          {STATE_LABEL[run.state]}
          {run.lastActivityAt !== null && ` · ${formatRunAgo(run.lastActivityAt, now)}`}
          <span className="runs-badges">
            <span className="runs-badge runs-badge-background">Background</span>
            <EngineBadge engine={run.engine} />
            <LocationBadge label={location} />
          </span>
        </span>
        {detail && <span className="runs-row-detail">{detail}</span>}
      </button>
    </li>
  )
}

function ActivityFilterBar({
  filter,
  onChange,
  hasBackground,
}: {
  filter: ActivityFilter
  onChange: (next: ActivityFilter) => void
  hasBackground: boolean
}) {
  if (!hasBackground) return null
  return (
    <div className="activity-filter" role="group" aria-label="Filter activity">
      <button
        type="button"
        className="runs-chip"
        aria-pressed={filter === 'all'}
        onClick={() => onChange('all')}
      >
        All
      </button>
      <button
        type="button"
        className="runs-chip"
        aria-pressed={filter === 'background'}
        onClick={() => onChange('background')}
      >
        Background
      </button>
    </div>
  )
}

function ActivityRunsBody({
  agents,
  chatRuns,
  sessions,
  now,
  onOpenChat,
  backgroundRuns,
  locations,
  listingReady,
  listError,
  filter,
}: {
  agents: readonly Agent[]
  chatRuns: readonly Run[]
  sessions: ReadonlyMap<string, Session>
  now: number
  onOpenChat: (sessionKey: string) => void
  backgroundRuns: readonly LocatedRun[]
  locations: Parameters<typeof LocationProblems>[0]['locations'] | null
  listingReady: boolean
  listError: boolean
  filter: ActivityFilter
}) {
  const items = buildActivityItems({
    chatRuns,
    backgroundRuns,
    sessions,
    agents,
    locationLabel: (id) => locationLabel(locations ?? undefined, id),
    filter,
    limit: ACTIVITY_LIMIT,
  })
  const anyProblem = locations?.some((location) => location.problem) ?? false

  const openBackground = (key: SessionKey) => {
    openSessionInPane(key)
  }

  return (
    <>
      {locations && <LocationProblems locations={locations} />}
      {listError && (
        <p className="runs-note" role="status">
          Could not read the runs. Retrying.
        </p>
      )}
      {!listingReady && !listError ? (
        <p className="runs-note">Loading runs…</p>
      ) : items.length === 0 ? (
        filter === 'background' ? (
          !anyProblem && <p className="runs-note">No background runs yet.</p>
        ) : (
          !anyProblem && <p className="runs-note">No recent activity.</p>
        )
      ) : (
        <ul className="runs-list">
          {items.map((item) =>
            item.kind === 'chat' ? (
              <ChatRunRow key={item.id} item={item} now={now} onOpen={onOpenChat} />
            ) : (
              <BackgroundRunRow key={item.id} item={item} now={now} onOpen={openBackground} />
            ),
          )}
        </ul>
      )}
    </>
  )
}

/**
 * Desktop bridge subscriber. Kept in its own component so the no-bridge path
 * never calls `useRuns`.
 */
function BridgedActivityRuns({
  agents,
  chatRuns,
  sessions,
  now,
  onOpenChat,
}: {
  agents: readonly Agent[]
  chatRuns: readonly Run[]
  sessions: ReadonlyMap<string, Session>
  now: number
  onOpenChat: (sessionKey: string) => void
}) {
  const [filter, setFilter] = useState<ActivityFilter>('all')
  const { listing, error } = useRuns()
  const runsNow = useRunsNow(1000)
  const clock = Math.max(now, runsNow)
  const backgroundRuns = listing?.runs ?? []
  const hasBackground = backgroundRuns.length > 0
  const listingReady = listing !== null
  const hasProblem = listing?.locations.some((location) => location.problem) ?? false

  if (
    !activityRunsVisible({
      chatRuns,
      backgroundCount: listingReady ? backgroundRuns.length : null,
      hasRunsBridge: true,
      hasLocationProblem: hasProblem || error,
    }) &&
    filter === 'all'
  ) {
    return null
  }

  return (
    <ActivityCard>
      <ActivityFilterBar filter={filter} onChange={setFilter} hasBackground={hasBackground} />
      <ActivityRunsBody
        agents={agents}
        chatRuns={chatRuns}
        sessions={sessions}
        now={clock}
        onOpenChat={onOpenChat}
        backgroundRuns={backgroundRuns}
        locations={listing?.locations ?? null}
        listingReady={listingReady}
        listError={error}
        filter={filter}
      />
    </ActivityCard>
  )
}

function ActivityCard({ children }: { children: ReactNode }) {
  return (
    <section className="rail-card" aria-labelledby="rail-activity">
      <h3 className="rail-card-title" id="rail-activity">
        <Icon name="bolt" size={14} />
        Activity
      </h3>
      <div className="runs-section runs-activity">{children}</div>
    </section>
  )
}

/** One Activity list: chat runs and background runs together, with a Background badge/filter. */
export function ActivityRuns({
  agents,
  chatRuns,
  sessions,
  now,
  onOpenChat,
}: {
  agents: readonly Agent[]
  chatRuns: readonly Run[]
  sessions: ReadonlyMap<string, Session>
  now: number
  onOpenChat: (sessionKey: string) => void
}) {
  if (!window.maru?.runs) {
    if (chatRuns.length === 0) return null
    const items = buildActivityItems({
      chatRuns,
      backgroundRuns: [],
      sessions,
      agents,
      locationLabel: () => 'This computer',
      filter: 'all',
      limit: ACTIVITY_LIMIT,
    })
    return (
      <ActivityCard>
        <ul className="runs-list">
          {items.map((item) =>
            item.kind === 'chat' ? (
              <ChatRunRow key={item.id} item={item} now={now} onOpen={onOpenChat} />
            ) : null,
          )}
        </ul>
      </ActivityCard>
    )
  }
  return (
    <BridgedActivityRuns
      agents={agents}
      chatRuns={chatRuns}
      sessions={sessions}
      now={now}
      onOpenChat={onOpenChat}
    />
  )
}
