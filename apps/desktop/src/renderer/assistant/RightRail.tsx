import * as Switch from '@radix-ui/react-switch'
import * as Tabs from '@radix-ui/react-tabs'
import { useState } from 'react'
import type { Agent, AttachmentInfo, Routine, Run, Session } from '../../shared/assistant'
import { ApprovalsBadge, ApprovalsSection } from '../approvals'
import { RunsActivity, RunsPanel } from '../runs'
import { useResolvedAppearance } from './agentAppearance'
import { AgentAvatar } from './Avatar'
import { useAssistant, useAssistantState, useNow } from './context'
import { EditAgentDialog } from './EditAgentDialog'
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
import {
  selectCurrentAgent,
  selectRecentSubagents,
  selectRuns,
  selectTranscript,
  type AssistantState,
  type RailTab,
} from './store'
import { MemoryPanel } from './MemoryPanel'
import { SubagentList } from './Subagents'
import { SubagentsPanel } from './SubagentsPanel'
import { IconButton } from './ui'

const TABS: { id: RailTab; label: string }[] = [
  { id: 'activity', label: 'Activity' },
  { id: 'library', label: 'Library' },
  { id: 'subagents', label: 'Subagents' },
  { id: 'runs', label: 'Runs' },
  { id: 'memory', label: 'Memory' },
]

function isRailTab(value: string): value is RailTab {
  return TABS.some((tab) => tab.id === value)
}

type LibraryFilter = 'all' | 'media' | 'files'

const LIBRARY_FILTERS: { id: LibraryFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'media', label: 'Media' },
  { id: 'files', label: 'Files' },
]

const RECENT_RUNS = 6
const RECENT_SUBAGENTS = 6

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
      <Switch.Root
        className="switch"
        checked={routine.enabled}
        disabled
        aria-label={`${routine.name} enabled`}
      >
        <Switch.Thumb className="switch-thumb" />
      </Switch.Root>
    </li>
  )
}

function Approvals() {
  const { hasApprovals } = useAssistant()
  if (hasApprovals) {
    return (
      <div className="rail-card rail-approvals">
        <ApprovalsSection />
      </div>
    )
  }
  return (
    <section className="rail-card" aria-labelledby="rail-approvals">
      <h3 className="rail-card-title" id="rail-approvals">
        <Icon name="shield" size={14} />
        Approvals
      </h3>
      <p className="rail-empty">Approvals need the desktop app.</p>
    </section>
  )
}

function Activity({
  state,
  agentId,
  now,
  onOpenRuns,
}: {
  state: AssistantState
  agentId: string | null
  now: number
  onOpenRuns: () => void
}) {
  const runs = selectRuns(state, agentId).slice(0, RECENT_RUNS)
  const subagents = selectRecentSubagents(state, agentId).slice(0, RECENT_SUBAGENTS)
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
      <section className="rail-card" aria-labelledby="rail-background-runs">
        <h3 className="rail-card-title" id="rail-background-runs">
          <Icon name="terminal" size={14} />
          Background runs
        </h3>
        <RunsActivity onOpenRun={onOpenRuns} />
      </section>
      <section className="rail-card" aria-labelledby="rail-subagents">
        <h3 className="rail-card-title" id="rail-subagents">
          <Icon name="subagents" size={14} />
          Subagents
        </h3>
        {subagents.length === 0 ? (
          <p className="rail-empty">No recent subagents.</p>
        ) : (
          <SubagentList subagents={subagents} now={now} label="Recent subagents" />
        )}
      </section>
      <Approvals />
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
        <p className="rail-footnote">Turn routines on or off in the Gateway config.</p>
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

function RailAgentHeader({ agent }: { agent: Agent }) {
  const appearance = useResolvedAppearance(agent.id, agent.name)
  const [editing, setEditing] = useState(false)
  return (
    <>
      <AgentAvatar id={agent.id} name={agent.name} size="lg" />
      <div className="rail-header-text">
        <h2 className="rail-title">{appearance.displayName}</h2>
        <p className="rail-subtitle" data-status={agent.status}>
          <span className="status-dot" data-status={agent.status} />
          {STATUS_LABELS[agent.status]}
        </p>
      </div>
      <IconButton
        label="Edit agent"
        icon="settings"
        iconSize={16}
        onClick={() => setEditing(true)}
      />
      {editing && (
        <EditAgentDialog key={agent.id} agent={agent} onClose={() => setEditing(false)} />
      )}
    </>
  )
}

export function RightRail() {
  const { store, hasApprovals } = useAssistant()
  const state = useAssistantState()
  const agent = selectCurrentAgent(state)
  const live =
    Object.values(state.runs).some((run) => run.state === 'running') ||
    Object.values(state.subagents).some((subagent) => subagent.state === 'running')
  const now = useNow(true, live ? 1000 : 30_000)
  const briefings = state.view?.kind === 'briefings'

  return (
    <aside className="right-rail" aria-label="Agent activity">
      <header className="rail-header">
        {agent ? (
          <RailAgentHeader agent={agent} />
        ) : (
          <>
            <span className="avatar" data-size="lg" data-glyph="icon">
              <Icon name={briefings ? 'inbox' : 'bolt'} size={22} />
            </span>
            <div className="rail-header-text">
              <h2 className="rail-title">{briefings ? 'Briefings' : 'Activity'}</h2>
            </div>
          </>
        )}
        <IconButton
          label="Close activity"
          icon="close"
          iconSize={16}
          onClick={() => store.dispatch({ type: 'rail-open', open: false })}
        />
      </header>
      <Tabs.Root
        className="rail-tabs"
        value={state.rail.tab}
        onValueChange={(tab) => isRailTab(tab) && store.dispatch({ type: 'rail-tab', tab })}
      >
        <Tabs.List className="tabs" aria-label="Activity, library, subagents, runs, and memory">
          {TABS.map((tab) => (
            <Tabs.Trigger key={tab.id} value={tab.id} className="tab">
              {tab.label}
              {tab.id === 'activity' && hasApprovals && <ApprovalsBadge />}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <Tabs.Content value="activity" className="rail-scroll">
          <Activity
            state={state}
            agentId={agent?.id ?? null}
            now={now}
            onOpenRuns={() => store.dispatch({ type: 'rail-tab', tab: 'runs' })}
          />
        </Tabs.Content>
        <Tabs.Content value="library" className="rail-scroll">
          <Library state={state} now={now} />
        </Tabs.Content>
        <Tabs.Content value="subagents" className="rail-panel">
          <SubagentsPanel />
        </Tabs.Content>
        <Tabs.Content value="runs" className="rail-panel">
          <RunsPanel />
        </Tabs.Content>
        <Tabs.Content value="memory" className="rail-scroll">
          <MemoryPanel />
        </Tabs.Content>
      </Tabs.Root>
    </aside>
  )
}
