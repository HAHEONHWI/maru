import { useMemo, useState } from 'react'
import type { AttachmentInfo, Routine, Run, Session } from '../../shared/assistant'
import { ApprovalsSection } from './ApprovalsSection'
import { Avatar } from './Avatar'
import { useAssistantState, useNow } from './context'
import {
  formatAge,
  formatAgo,
  formatBytes,
  formatDuration,
  formatNextRun,
  RUN_STATE_LABELS,
  STATUS_LABELS,
} from './format'
import { Icon } from './icons'
import { selectCurrentAgent, selectRuns, selectTranscript, type AssistantState } from './store'

type Tab = 'activity' | 'library'
type LibraryFilter = 'all' | 'media' | 'files'

const LIBRARY_FILTERS: { id: LibraryFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'media', label: 'Media' },
  { id: 'files', label: 'Files' },
]

const RECENT_RUNS = 6

function isMedia(attachment: AttachmentInfo): boolean {
  return /^(image|video|audio)\//.test(attachment.mimeType)
}

function RunRow({ run, session, now }: { run: Run; session: Session | undefined; now: number }) {
  const elapsed = (run.endedAt ?? now) - run.startedAt
  return (
    <li className="run-row" data-state={run.state}>
      <span className="run-state-dot" aria-hidden="true" />
      <span className="run-row-text">
        <span className="run-row-title">{session?.title ?? 'Background run'}</span>
        <span className="run-row-detail">
          {run.state === 'running'
            ? (run.progress ?? 'Working…')
            : (run.error ??
              `${formatAgo(run.endedAt ?? run.startedAt, now)} · took ${formatDuration(elapsed)}`)}
        </span>
      </span>
      <span className="run-row-elapsed">
        {run.state === 'running' ? formatDuration(elapsed) : RUN_STATE_LABELS[run.state]}
      </span>
    </li>
  )
}

function RoutineRow({ routine, now }: { routine: Routine; now: number }) {
  return (
    <li className="routine-row">
      <span className="routine-row-text">
        <span className="routine-row-title">{routine.name}</span>
        <span className="routine-row-detail">
          <Icon name="clock" size={12} />
          {routine.enabled ? formatNextRun(routine.nextRunAt, now) : 'Paused'}
        </span>
      </span>
      <span
        className="switch"
        role="switch"
        aria-checked={routine.enabled}
        aria-readonly="true"
        aria-label={`${routine.name} ${routine.enabled ? 'enabled' : 'paused'}`}
        title="Edit routines in the Gateway config"
      />
    </li>
  )
}

function Activity({
  state,
  agentId,
  now,
}: {
  state: AssistantState
  agentId: string | null
  now: number
}) {
  const runs = selectRuns(state, agentId).slice(0, RECENT_RUNS)
  const sessions = new Map(state.index.sessions.map((session) => [session.key, session]))
  const routines = state.index.routines
    .filter((routine) => agentId === null || routine.agentId === agentId)
    .sort((a, b) => (a.nextRunAt ?? Infinity) - (b.nextRunAt ?? Infinity))
  return (
    <div className="rail-cards">
      <section className="rail-card" aria-labelledby="rail-runs">
        <h3 className="rail-card-title" id="rail-runs">
          <Icon name="bolt" size={14} />
          Runs
        </h3>
        {runs.length === 0 ? (
          <p className="rail-empty">No recent runs.</p>
        ) : (
          <ul className="rail-list">
            {runs.map((run) => (
              <RunRow key={run.runId} run={run} session={sessions.get(run.sessionKey)} now={now} />
            ))}
          </ul>
        )}
      </section>
      <ApprovalsSection />
      <section className="rail-card" aria-labelledby="rail-routines">
        <h3 className="rail-card-title" id="rail-routines">
          <Icon name="clock" size={14} />
          Upcoming routines
        </h3>
        {routines.length === 0 ? (
          <p className="rail-empty">No upcoming routines.</p>
        ) : (
          <ul className="rail-list">
            {routines.map((routine) => (
              <RoutineRow key={routine.id} routine={routine} now={now} />
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

function Library({ state, now }: { state: AssistantState; now: number }) {
  const [filter, setFilter] = useState<LibraryFilter>('all')
  const transcript = selectTranscript(state)
  const attachments = (transcript?.status === 'ready' ? transcript.messages : []).flatMap(
    (message) =>
      message.attachments.map((attachment, index) => ({
        key: `${message.id}-${index}`,
        attachment,
        timestamp: message.timestamp,
      })),
  )
  const shown = attachments.filter(
    ({ attachment }) => filter === 'all' || (filter === 'media') === isMedia(attachment),
  )
  return (
    <div className="rail-cards">
      <div className="filter-chips" role="group" aria-label="Filter files">
        {LIBRARY_FILTERS.map((option) => (
          <button
            key={option.id}
            type="button"
            className="filter-chip"
            aria-pressed={filter === option.id}
            onClick={() => setFilter(option.id)}
          >
            {option.label}
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <p className="rail-empty">Files shared in this chat show up here.</p>
      ) : (
        <ul className="library-list">
          {shown.map(({ key, attachment, timestamp }) => (
            <li key={key} className="library-row">
              <span className="library-icon">
                <Icon name={isMedia(attachment) ? 'image' : 'file'} size={16} />
              </span>
              <span className="library-row-text">
                <span className="library-row-title">{attachment.name}</span>
                <span className="library-row-detail">
                  {formatBytes(attachment.size)} · {formatAge(timestamp, now)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function RightRail({ onClose }: { onClose(): void }) {
  const state = useAssistantState()
  const [tab, setTab] = useState<Tab>('activity')
  const agent = selectCurrentAgent(state)
  const hasRunning = useMemo(
    () => Object.values(state.runs).some((run) => run.state === 'running'),
    [state.runs],
  )
  const now = useNow(true, hasRunning ? 1000 : 30_000)
  const briefings = state.view?.kind === 'briefings'

  return (
    <aside className="right-rail" aria-label="Agent activity">
      <header className="rail-header">
        {agent ? (
          <Avatar id={agent.id} name={agent.name} emoji={agent.emoji} size="lg" />
        ) : (
          <span className="avatar" data-size="lg" data-glyph="icon">
            <Icon name={briefings ? 'inbox' : 'bolt'} size={22} />
          </span>
        )}
        <div className="rail-header-text">
          <h2 className="rail-title">{agent?.name ?? (briefings ? 'Briefings' : 'Activity')}</h2>
          {agent && (
            <p className="rail-subtitle" data-status={agent.status}>
              <span className="status-dot" data-status={agent.status} />
              {STATUS_LABELS[agent.status]}
            </p>
          )}
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label="Close activity"
          title="Close"
          onClick={onClose}
        >
          <Icon name="close" size={16} />
        </button>
      </header>
      <div className="tabs" role="tablist" aria-label="Activity and library">
        {(['activity', 'library'] as const).map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            className="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
          >
            {id === 'activity' ? 'Activity' : 'Library'}
          </button>
        ))}
      </div>
      <div className="rail-scroll" role="tabpanel">
        {tab === 'activity' ? (
          <Activity state={state} agentId={agent?.id ?? null} now={now} />
        ) : (
          <Library state={state} now={now} />
        )}
      </div>
    </aside>
  )
}
