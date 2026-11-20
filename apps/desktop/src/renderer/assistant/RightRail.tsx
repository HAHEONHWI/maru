import * as Dialog from '@radix-ui/react-dialog'
import * as Switch from '@radix-ui/react-switch'
import * as Tabs from '@radix-ui/react-tabs'
import { lazy, Suspense, useState, type CSSProperties } from 'react'
import type { Agent, Routine } from '../../shared/assistant'
import { ApprovalsBadge, ApprovalsSection } from '../approvals'
import { useApprovals } from '../approvals/useApprovals'
import '../runs/runs.css'
import { useResolvedAppearance } from './agentAppearance'
import { AgentAvatar } from './Avatar'
import { useAssistant, useAssistantState, useNow, usePortalContainer } from './context'
import { EditAgentDialog } from './EditAgentDialog'
import { formatNextRun, STATUS_LABELS } from './format'
import { Icon } from './icons'
import { JobsPanel } from './JobsPanel'
import {
  normalizeRailTab,
  selectCurrentAgent,
  selectRecentSubagents,
  selectRoutinePending,
  selectRoutines,
  type AssistantState,
  type RailTab,
} from './store'
import { routineEditorFor } from '../../shared/routine-schedule'
import { RoutineDialog } from './RoutineDialog'
import { ScheduleEditorDialog } from './ScheduleEditor'
import { PanelResizeHandle } from './PanelResizeHandle'
import { SubagentList } from './Subagents'
import { SubagentsPanel } from './SubagentsPanel'
import { resolveTheme, sidebarSurfaceColor, useAppearance } from './settings'
import { IconButton } from './ui'
import { rosterJobSubtitle } from './jobRoster'
import { useJobs } from './useJobs'

const MemoryPanel = lazy(() =>
  import('./MemoryPanel').then((mod) => ({ default: mod.MemoryPanel })),
)

const TABS: { id: RailTab; label: string }[] = [
  { id: 'workers', label: 'Workers' },
  { id: 'memory', label: 'Memory' },
]

function isRailTab(value: string): value is RailTab {
  return (
    value === 'workers' ||
    value === 'jobs' ||
    value === 'memory' ||
    value === 'activity' ||
    value === 'runs'
  )
}

const RECENT_SUBAGENTS = 6

const LAST_STATUS_LABELS: Record<NonNullable<Routine['lastStatus']>, string> = {
  ok: 'Last run ok',
  error: 'Last run failed',
  skipped: 'Last run skipped',
}

export function RoutineRow({ routine, now }: { routine: Routine; now: number }) {
  const { store } = useAssistant()
  const state = useAssistantState()
  const container = usePortalContainer()
  const [scheduleLabel, setScheduleLabel] = useState<string | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const pending = selectRoutinePending(state, routine.id)
  const server = routine.backend === 'maru-server'
  const enabled = routine.enabled
  const schedule = scheduleLabel ?? routine.schedule

  const toggle = (next: boolean) => {
    if (pending) return
    setError(null)
    void store.setRoutineEnabled(routine.id, next).then((result) => {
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
    setConfirmOpen(false)
    setError(null)
    void store.runRoutine(routine.id).then((result) => {
      if (!result.ok) setError(result.error)
    })
  }

  const nextLabel = routine.enabled ? formatNextRun(routine.nextRunAt, now) : 'Paused'
  const statusLabel = routine.lastStatus ? LAST_STATUS_LABELS[routine.lastStatus] : 'No runs yet'

  return (
    <li
      className="routine-row"
      data-enabled={enabled ? 'true' : 'false'}
      data-pending={pending || undefined}
    >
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
          {(server || routineEditorFor(routine).kind !== 'readonly') && (
            <button
              type="button"
              className="routine-run-button"
              aria-label={server ? `Edit ${routine.name}` : `Edit schedule for ${routine.name}`}
              onClick={() => {
                setError(null)
                setEditOpen(true)
              }}
            >
              Edit
            </button>
          )}
          {editOpen && server && routine.agentId && (
            <RoutineDialog
              agentId={routine.agentId}
              routine={routine}
              onClose={() => setEditOpen(false)}
            />
          )}
          {editOpen && !server && (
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
          <Dialog.Root open={confirmOpen} onOpenChange={setConfirmOpen}>
            <Dialog.Trigger asChild>
              <button
                type="button"
                className="routine-run-button"
                aria-label={`Run ${routine.name} now`}
              >
                Run now
              </button>
            </Dialog.Trigger>
            <Dialog.Portal container={container}>
              <Dialog.Overlay className="scrim" data-align="center" />
              <Dialog.Content className="routine-run-dialog">
                <Dialog.Title className="routine-run-dialog-title">
                  Run {routine.name} now?
                </Dialog.Title>
                <Dialog.Description className="routine-run-dialog-description">
                  {server
                    ? 'Maru asks the Maru Server to start this routine now. Its card lands in the chat.'
                    : 'Maru asks the Gateway to start this routine immediately.'}
                </Dialog.Description>
                <div className="routine-run-dialog-actions">
                  <Dialog.Close asChild>
                    <button type="button" className="text-button">
                      Cancel
                    </button>
                  </Dialog.Close>
                  <button
                    type="button"
                    className="text-button"
                    data-variant="primary"
                    onClick={runNow}
                  >
                    Run now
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

function ApprovalsCard({ gateway }: { gateway: boolean }) {
  const snapshot = useApprovals()
  const pending = snapshot?.pending ?? []
  const link = snapshot?.link
  const hasStatus = Boolean(link && link.state !== 'connected' && link.state !== 'connecting')
  // Hide the card while connected with nothing waiting; keep it for offline/pairing status.
  if (snapshot && pending.length === 0 && !hasStatus && link?.state === 'connected') return null
  if (!gateway && pending.length === 0) return null
  return (
    <div className="rail-card rail-approvals">
      <ApprovalsSection gateway={gateway} />
    </div>
  )
}

function Approvals({ gateway }: { gateway: boolean }) {
  const { hasApprovals } = useAssistant()
  if (!hasApprovals) return null
  return <ApprovalsCard gateway={gateway} />
}

function WorkersRail({
  state,
  agentId,
  now,
}: {
  state: AssistantState
  agentId: string | null
  now: number
}) {
  const subagents = selectRecentSubagents(state, agentId).slice(0, RECENT_SUBAGENTS)
  const [creating, setCreating] = useState(false)
  const server = selectCurrentAgent(state)?.backend === 'maru-server'
  const routines = selectRoutines(state)
    .filter((routine) => agentId === null || routine.agentId === agentId)
    .sort((a, b) => (a.nextRunAt ?? Infinity) - (b.nextRunAt ?? Infinity))
  return (
    <div className="rail-cards">
      <JobsPanel state={state} agentId={agentId} now={now} />
      {subagents.length > 0 && (
        <section className="rail-card" aria-labelledby="rail-subagents">
          <h3 className="rail-card-title" id="rail-subagents">
            <Icon name="subagents" size={14} />
            Subagents
          </h3>
          <SubagentList subagents={subagents} now={now} label="Recent subagents" />
        </section>
      )}
      <Approvals gateway={!server} />
      {(routines.length > 0 || (server && agentId)) && (
        <section className="rail-card" aria-labelledby="rail-routines">
          <div className="rail-card-header">
            <h3 className="rail-card-title" id="rail-routines">
              <Icon name="clock" size={14} />
              Upcoming routines
            </h3>
            {server && agentId && (
              <button
                type="button"
                className="routine-run-button"
                onClick={() => setCreating(true)}
              >
                New routine
              </button>
            )}
          </div>
          {routines.length > 0 ? (
            <ul className="rail-list">
              {routines.map((routine) => (
                <RoutineRow key={routine.id} routine={routine} now={now} />
              ))}
            </ul>
          ) : (
            <p className="rail-empty">No routines yet.</p>
          )}
          {creating && agentId && (
            <RoutineDialog agentId={agentId} onClose={() => setCreating(false)} />
          )}
        </section>
      )}
    </div>
  )
}

function RailAgentHeader({ agent }: { agent: Agent }) {
  const appearance = useResolvedAppearance(agent.id, agent.name)
  const [editing, setEditing] = useState(false)
  const sessionKey = null
  const snapshot = useJobs(agent.id, sessionKey)
  const jobLine = snapshot ? rosterJobSubtitle(snapshot.workers) : null
  return (
    <>
      <AgentAvatar id={agent.id} name={agent.name} size="lg" />
      <div className="rail-header-text">
        <h2 className="rail-title">{appearance.displayName}</h2>
        <p className="rail-subtitle" data-status={agent.status}>
          <span className="status-dot" data-status={agent.status} />
          {jobLine ?? STATUS_LABELS[agent.status]}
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

  const open = state.rail.open
  const tab = normalizeRailTab(isRailTab(state.rail.tab) ? state.rail.tab : 'workers')
  const tabIndex = Math.max(
    0,
    TABS.findIndex((candidate) => candidate.id === tab),
  )
  const childOpen = state.rail.child != null
  const appearance = useAppearance()
  const resolvedTheme = resolveTheme(appearance.theme)
  const railBg = sidebarSurfaceColor(resolvedTheme)

  return (
    <aside
      className="right-rail"
      data-theme={resolvedTheme}
      data-material={appearance.material}
      style={appearance.material === 'solid' ? { backgroundColor: railBg } : undefined}
      aria-label="Agent workers"
      aria-hidden={!open}
      inert={!open ? true : undefined}
    >
      <PanelResizeHandle
        label="Resize workers panel"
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
              <Icon name="bolt" size={22} />
            </span>
            <div className="rail-header-text">
              <h2 className="rail-title">Workers</h2>
            </div>
          </>
        )}
        <IconButton
          label="Close workers"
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
            isRailTab(next) && store.dispatch({ type: 'rail-tab', tab: normalizeRailTab(next) })
          }
        >
          <Tabs.List
            className="tabs"
            aria-label="Workers and memory"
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
                {candidate.id === 'workers' && hasApprovals && <ApprovalsBadge />}
              </Tabs.Trigger>
            ))}
          </Tabs.List>
          <Tabs.Content value="workers" className="rail-scroll">
            <WorkersRail state={state} agentId={agent?.id ?? null} now={now} />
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
