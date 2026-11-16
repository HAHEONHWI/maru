import * as Dialog from '@radix-ui/react-dialog'
import * as Switch from '@radix-ui/react-switch'
import * as Tabs from '@radix-ui/react-tabs'
import { lazy, Suspense, useState, type CSSProperties } from 'react'
import type { Agent, Routine, Run, Session } from '../../shared/assistant'
import { ApprovalsBadge, ApprovalsSection } from '../approvals'
import { RunsActivity } from '../runs/RunsActivity'
import '../runs/runs.css'
import { useResolvedAppearance } from './agentAppearance'
import { AgentAvatar } from './Avatar'
import { useAssistant, useAssistantState, useNow, usePortalContainer } from './context'
import { EditAgentDialog } from './EditAgentDialog'
import { formatAgo, formatDuration, formatNextRun, RUN_STATE_LABELS, STATUS_LABELS } from './format'
import { Icon } from './icons'
import {
  selectCurrentAgent,
  selectRecentSubagents,
  selectRuns,
  type AssistantState,
  type RailTab,
} from './store'
import { ScheduleEditorDialog } from './ScheduleEditor'
import { PanelResizeHandle } from './PanelResizeHandle'
import { SubagentList } from './Subagents'
import { SubagentsPanel } from './SubagentsPanel'
import { IconButton } from './ui'

const RunsPanel = lazy(() =>
  import('../runs/RunsPanel').then((mod) => ({ default: mod.RunsPanel })),
)
const MemoryPanel = lazy(() =>
  import('./MemoryPanel').then((mod) => ({ default: mod.MemoryPanel })),
)

const TABS: { id: RailTab; label: string }[] = [
  { id: 'activity', label: 'Activity' },
  { id: 'runs', label: 'Runs' },
  { id: 'memory', label: 'Memory' },
]

function isRailTab(value: string): value is RailTab {
  return TABS.some((tab) => tab.id === value)
}

const RECENT_RUNS = 6
const RECENT_SUBAGENTS = 6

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

const LAST_STATUS_LABELS: Record<NonNullable<Routine['lastStatus']>, string> = {
  ok: 'Last run ok',
  error: 'Last run failed',
  skipped: 'Last run skipped',
}

function RoutineRow({ routine, now }: { routine: Routine; now: number }) {
  const { store } = useAssistant()
  const container = usePortalContainer()
  const [optimistic, setOptimistic] = useState<boolean | null>(null)
  const [scheduleLabel, setScheduleLabel] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [running, setRunning] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const enabled = optimistic ?? routine.enabled
  const schedule = scheduleLabel ?? routine.schedule

  const toggle = (next: boolean) => {
    if (pending) return
    setOptimistic(next)
    setPending(true)
    setError(null)
    void store.setRoutineEnabled(routine.id, next).then((result) => {
      setPending(false)
      setOptimistic(null)
      if (!result.ok) setError(result.error)
    })
  }

  const openSession = () => {
    setError(null)
    void store.openRoutineSession(routine.id).then((result) => {
      if (!result.ok) {
        setError(result.error)
        return
      }
      store.dispatch({ type: 'select-session', sessionKey: result.sessionKey })
    })
  }

  const runNow = () => {
    if (running) return
    setRunning(true)
    setError(null)
    void store.runRoutine(routine.id).then((result) => {
      setRunning(false)
      setConfirmOpen(false)
      if (!result.ok) setError(result.error)
    })
  }

  const nextLabel = routine.enabled ? formatNextRun(routine.nextRunAt, now) : 'Paused'
  const statusLabel = routine.lastStatus ? LAST_STATUS_LABELS[routine.lastStatus] : 'No runs yet'

  return (
    <li className="routine-row" data-enabled={enabled ? 'true' : 'false'}>
      <div className="routine-row-main">
        <button type="button" className="routine-row-open" onClick={openSession}>
          <span className="routine-row-title">{routine.name}</span>
          <span className="routine-row-detail">
            <Icon name="clock" size={12} />
            <span>{schedule}</span>
            <span aria-hidden="true">·</span>
            <span>{nextLabel}</span>
            <span aria-hidden="true">·</span>
            <span data-status={routine.lastStatus ?? 'none'}>{statusLabel}</span>
          </span>
        </button>
        <div className="routine-row-actions">
          <button
            type="button"
            className="routine-run-button"
            aria-label={`Edit schedule for ${routine.name}`}
            onClick={() => {
              setError(null)
              setEditOpen(true)
            }}
          >
            Edit
          </button>
          {editOpen && (
            <ScheduleEditorDialog
              routine={routine}
              open={editOpen}
              onOpenChange={setEditOpen}
              onSaved={(label) => setScheduleLabel(label)}
              onError={(message) => {
                setScheduleLabel(null)
                setError(message)
              }}
            />
          )}
          <Dialog.Root open={confirmOpen} onOpenChange={(open) => setConfirmOpen(open && !running)}>
            <Dialog.Trigger asChild>
              <button
                type="button"
                className="routine-run-button"
                disabled={running}
                aria-label={`Run ${routine.name} now`}
              >
                {running ? 'Running…' : 'Run now'}
              </button>
            </Dialog.Trigger>
            <Dialog.Portal container={container}>
              <Dialog.Overlay className="scrim" data-align="center" />
              <Dialog.Content className="routine-run-dialog">
                <Dialog.Title className="routine-run-dialog-title">
                  Run {routine.name} now?
                </Dialog.Title>
                <Dialog.Description className="routine-run-dialog-description">
                  Maru asks the Gateway to start this routine immediately.
                </Dialog.Description>
                <div className="routine-run-dialog-actions">
                  <Dialog.Close asChild>
                    <button type="button" className="text-button" disabled={running}>
                      Cancel
                    </button>
                  </Dialog.Close>
                  <button
                    type="button"
                    className="text-button"
                    data-variant="primary"
                    disabled={running}
                    onClick={runNow}
                  >
                    {running ? 'Running…' : 'Run now'}
                  </button>
                </div>
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
          <Switch.Root
            className="switch"
            checked={enabled}
            disabled={pending}
            onCheckedChange={toggle}
            aria-label={`${routine.name} enabled`}
          >
            <Switch.Thumb className="switch-thumb" />
          </Switch.Root>
        </div>
      </div>
      {error && (
        <p className="routine-row-error" role="alert">
          {error}
        </p>
      )}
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
      </section>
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

type ResizeProps = {
  width: number
  widthMin: number
  widthMax: number
  onWidthChange(width: number): void
  onWidthReset(): void
  onResizeDragChange(dragging: boolean): void
}

export function RightRail({
  width,
  widthMin,
  widthMax,
  onWidthChange,
  onWidthReset,
  onResizeDragChange,
}: ResizeProps) {
  const { store, hasApprovals } = useAssistant()
  const state = useAssistantState()
  const agent = selectCurrentAgent(state)
  const live =
    Object.values(state.runs).some((run) => run.state === 'running') ||
    Object.values(state.subagents).some((subagent) => subagent.state === 'running')
  const now = useNow(true, live ? 1000 : 30_000)
  const briefings = state.view?.kind === 'briefings'

  const open = state.rail.open
  const tab = isRailTab(state.rail.tab) ? state.rail.tab : 'activity'
  const tabIndex = Math.max(
    0,
    TABS.findIndex((candidate) => candidate.id === tab),
  )
  const childOpen = state.rail.child != null

  return (
    <aside
      className="right-rail"
      aria-label="Agent activity"
      aria-hidden={!open}
      inert={!open ? true : undefined}
    >
      <PanelResizeHandle
        label="Resize activity panel"
        edge="start"
        value={width}
        min={widthMin}
        max={widthMax}
        direction={-1}
        onChange={onWidthChange}
        onReset={onWidthReset}
        onDragChange={onResizeDragChange}
      />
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
      {childOpen ? (
        <div className="rail-panel">
          <SubagentsPanel />
        </div>
      ) : (
        <Tabs.Root
          className="rail-tabs"
          value={tab}
          onValueChange={(next) =>
            isRailTab(next) && store.dispatch({ type: 'rail-tab', tab: next })
          }
        >
          <Tabs.List
            className="tabs"
            aria-label="Activity, runs, and memory"
            style={
              {
                '--tab-count': TABS.length,
                '--tab-index': tabIndex,
              } as CSSProperties
            }
          >
            {TABS.map((candidate) => (
              <Tabs.Trigger key={candidate.id} value={candidate.id} className="tab">
                {candidate.label}
                {candidate.id === 'activity' && hasApprovals && <ApprovalsBadge />}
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
          <Tabs.Content value="runs" className="rail-panel">
            <Suspense fallback={<p className="runs-note">Loading runs…</p>}>
              <RunsPanel />
            </Suspense>
          </Tabs.Content>
          <Tabs.Content value="memory" className="rail-scroll">
            <Suspense fallback={<p className="runs-note">Loading memory…</p>}>
              <MemoryPanel />
            </Suspense>
          </Tabs.Content>
        </Tabs.Root>
      )}
    </aside>
  )
}
