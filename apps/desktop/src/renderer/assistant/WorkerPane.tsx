import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import * as RadioGroup from '@radix-ui/react-radio-group'
import { useEffect, useId, useMemo, useState } from 'react'
import type { WorkerView, WorkersControlResult } from '../../shared/jobs'
import { workerTranscriptKey } from '../../shared/worker-transcript'
import type { RunControl, SessionKey } from '../../shared/runs'
import { requestRunControl } from '../runs/controlRequests'
import { SessionTerminal } from '../runs/SessionTerminal'
import { useRuns } from '../runs/useRuns'
import { botComputerStore } from './botComputerModel'
import { Composer } from './Composer'
import { useAssistant, useAssistantState, useNow, usePortalContainer } from './context'
import { formatDuration } from './format'
import { Icon } from './icons'
import { ServerWorkerTerminal } from './ServerWorkerTerminal'
import { StartWorkerDialog } from './StartWorkerDialog'
import { selectAgents, selectRecentSubagents, selectSessionTimeline } from './store'
import { SubagentList } from './Subagents'
import { Thread } from './Thread'
import { IconButton } from './ui'
import { WorkerDeviceChip, WorkerDot, WorkerList } from './WorkerRows'
import { workerRunKey } from './workerRun'
import { workerStopButton, type WorkerStopButton } from './workerStop'
import { workerTimeline } from './workerTimeline'
import { withWorkerDraft } from './workerStream'
import { setWorkerViewMode, useWorkerViewMode, type WorkerViewMode } from './workerViewMode'
import {
  isLiveWorker,
  workerElapsedMs,
  workerEngineLabel,
  workerSessionKey,
  workerSections,
  workerStatusLabel,
  type WorkerSections,
} from './workerView'
import './workers.css'

const WORKED: Record<WorkerView['status'], string> = {
  queued: 'Working for',
  running: 'Working for',
  waiting: 'Working for',
  blocked: 'Working for',
  stale: 'Worked for',
  done: 'Worked for',
  failed: 'Failed after',
  cancelled: 'Stopped after',
}

function workedLine(worker: WorkerView, now: number): string {
  const verb = worker.stale ? 'Worked for' : WORKED[worker.status]
  return `${verb} ${formatDuration(workerElapsedMs(worker, now))}`
}

function CloseButton() {
  return (
    <IconButton
      label="Close Workers"
      icon="close"
      iconSize={16}
      size="sm"
      onClick={() => botComputerStore.close()}
    />
  )
}

type Notice = { tone: 'info' | 'error'; text: string }

function WorkerMenu({
  worker,
  agentId,
  runKey,
  stopButton,
  onStop,
  onServerControl,
  onNotice,
}: {
  worker: WorkerView
  agentId: string
  runKey: SessionKey | null
  stopButton: WorkerStopButton
  onStop(): void
  onServerControl(control: RunControl): void
  onNotice(notice: Notice | null): void
}) {
  const { workers: api } = useAssistant()
  const container = usePortalContainer()
  const can = (cap: WorkerView['capabilities'][number]) => worker.capabilities.includes(cap)
  const target = { agentId, workerId: worker.id }
  const url = worker.links?.url ?? worker.links?.prUrl
  const run = async (action: () => Promise<WorkersControlResult>) => {
    onNotice(null)
    const result = await action()
    if (!result.ok) onNotice({ tone: 'error', text: result.error })
  }
  const takeControl = async () => {
    if (!api) return
    onNotice(null)
    if (worker.serverTerminal) {
      onServerControl('control')
      setWorkerViewMode('terminal')
      return
    }
    const result = await api.takeControl(target)
    if (!result.ok) {
      onNotice({ tone: 'error', text: result.error })
      return
    }
    if (runKey) {
      requestRunControl(runKey, 'control')
      setWorkerViewMode('terminal')
      return
    }
    onNotice({
      tone: 'info',
      text: `Attach on ${result.where.label}: tmux attach -t ${result.attach.target}`,
    })
  }
  const release = async () => {
    if (!api) return
    if (worker.serverTerminal) {
      onServerControl('watching')
      return
    }
    if (runKey) requestRunControl(runKey, 'watching')
    await run(() => api.release(target))
  }
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className="icon-button" data-size="sm" aria-label="Worker actions">
        <Icon name="more" size={16} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={container}>
        <DropdownMenu.Content className="menu" side="bottom" align="end" sideOffset={6}>
          {api && can('takeControl') ? (
            <DropdownMenu.Item className="menu-item" onSelect={() => void takeControl()}>
              <Icon name="terminal" />
              Take control
            </DropdownMenu.Item>
          ) : null}
          {api && can('release') ? (
            <DropdownMenu.Item className="menu-item" onSelect={() => void release()}>
              <Icon name="restore" />
              Release
            </DropdownMenu.Item>
          ) : null}
          {api && can('rerun') ? (
            <DropdownMenu.Item
              className="menu-item"
              onSelect={() => void run(() => api.rerun(target))}
            >
              <Icon name="retry" />
              Re-run
            </DropdownMenu.Item>
          ) : null}
          {can('open') && url ? (
            <DropdownMenu.Item className="menu-item" asChild>
              <a href={url} target="_blank" rel="noreferrer">
                <Icon name="globe" />
                Open link
              </a>
            </DropdownMenu.Item>
          ) : null}
          <DropdownMenu.Item
            className="menu-item"
            onSelect={() =>
              botComputerStore.open(agentId, 'takeover', { kind: 'worker', workerId: worker.id })
            }
          >
            <Icon name="maximize" />
            Full screen
          </DropdownMenu.Item>
          {stopButton === 'stop' ? (
            <DropdownMenu.Item className="menu-item" data-variant="danger" onSelect={onStop}>
              <Icon name="stop" />
              Stop
            </DropdownMenu.Item>
          ) : null}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

function RecordTranscript({ worker, now }: { worker: WorkerView; now: number }) {
  const links = [worker.links?.prUrl, worker.links?.url].filter((link): link is string =>
    Boolean(link),
  )
  return (
    <div
      className="thread worker-transcript"
      role="log"
      aria-label={`${worker.title} conversation`}
    >
      <div className="message" data-role="user">
        <div className="bubble">
          <p className="plain-text">{worker.instruction ?? worker.title}</p>
        </div>
      </div>
      <p className="worker-transcript-worked">{workedLine(worker, now)}</p>
      {worker.output ? (
        <pre className="worker-transcript-output">{worker.output}</pre>
      ) : (
        <p className="worker-transcript-note">
          {worker.progress ?? (isLiveWorker(worker) ? 'Working…' : workerStatusLabel(worker))}
        </p>
      )}
      {links.length > 0 ? (
        <ul className="worker-transcript-links">
          {links.map((link) => (
            <li key={link}>
              <a href={link} target="_blank" rel="noreferrer">
                {link}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="worker-transcript-meta">
        {worker.where.label} · {workerEngineLabel(worker)}
      </p>
    </div>
  )
}

function TurnTranscript({ worker }: { worker: WorkerView }) {
  const items = useMemo(() => withWorkerDraft(workerTimeline(worker), worker), [worker])
  return <Thread items={items} label={`${worker.title} conversation`} />
}

const VIEW_LABELS: Record<WorkerViewMode, string> = {
  conversation: 'Conversation',
  terminal: 'Terminal',
}

function ViewToggle({
  view,
  terminal,
  hintId,
}: {
  view: WorkerViewMode
  terminal: boolean
  hintId: string | undefined
}) {
  return (
    <RadioGroup.Root
      className="segmented worker-view-toggle"
      aria-label="Worker view"
      orientation="horizontal"
      value={view}
      onValueChange={(value) => {
        if (value === 'conversation' || value === 'terminal') setWorkerViewMode(value)
      }}
    >
      {(['conversation', 'terminal'] as const).map((mode) => {
        const disabled = mode === 'terminal' && !terminal
        return (
          <RadioGroup.Item
            key={mode}
            value={mode}
            className="segment"
            disabled={disabled}
            aria-describedby={disabled ? hintId : undefined}
          >
            {VIEW_LABELS[mode]}
          </RadioGroup.Item>
        )
      })}
    </RadioGroup.Root>
  )
}

function TerminalHint({ worker, id }: { worker: WorkerView; id: string }) {
  if (!worker.attach || worker.serverTerminal) return null
  return (
    <div className="worker-pane-hint-group">
      <p className="worker-pane-hint" id={id}>
        Add {worker.where.label} as a location in Settings → Workspaces to watch this terminal, or
        run <code>tmux attach -t {worker.attach.target}</code> there.
      </p>
    </div>
  )
}

function SessionTranscript({
  worker,
  sessionKey,
  now,
}: {
  worker: WorkerView
  sessionKey: string
  now: number
}) {
  const { store } = useAssistant()
  const state = useAssistantState()
  useEffect(() => store.loadTranscript(sessionKey), [store, sessionKey, worker.updatedAt])
  const transcript = state.transcripts[sessionKey]
  const items = useMemo(
    () => selectSessionTimeline(state, sessionKey, now),
    [state, sessionKey, now],
  )
  if (transcript?.status === 'ready' && items.length > 0) {
    return <Thread key={sessionKey} items={items} label={`${worker.title} conversation`} />
  }
  if (transcript?.status === 'ready' || transcript?.status === 'failed') {
    return <RecordTranscript worker={worker} now={now} />
  }
  return <p className="worker-pane-empty">Loading…</p>
}

function AttachedWorkerDetail({ worker, agentId }: { worker: WorkerView; agentId: string }) {
  const { listing } = useRuns()
  return (
    <WorkerDetailView worker={worker} agentId={agentId} runKey={workerRunKey(listing, worker.id)} />
  )
}

function WorkerDetail({ worker, agentId }: { worker: WorkerView; agentId: string }) {
  return worker.attach && !worker.serverTerminal ? (
    <AttachedWorkerDetail worker={worker} agentId={agentId} />
  ) : (
    <WorkerDetailView worker={worker} agentId={agentId} runKey={null} />
  )
}

function WorkerDetailView({
  worker,
  agentId,
  runKey,
}: {
  worker: WorkerView
  agentId: string
  runKey: SessionKey | null
}) {
  const { workers: api } = useAssistant()
  const now = useNow(isLiveWorker(worker), 1000)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [serverControl, setServerControl] = useState<RunControl>('watching')
  const preferred = useWorkerViewMode()
  const sessionKey =
    workerSessionKey(worker) ??
    (worker.transcriptConversation ? workerTranscriptKey(worker.transcriptConversation) : null)
  const hintId = useId()
  const hasServerTerminal = Boolean(worker.serverTerminal && api?.terminalAttach)
  const terminal = runKey !== null || hasServerTerminal
  const hasAttach = Boolean(worker.attach || hasServerTerminal)
  const view = hasAttach && terminal ? preferred : 'conversation'
  const [stopRequestedFor, setStopRequestedFor] = useState<string | null>(null)
  const stopButton = workerStopButton(worker, { canControl: Boolean(api), stopRequestedFor })
  const stop = () => {
    if (!api || stopButton !== 'stop') return
    const run = worker.startedAt
    setNotice(null)
    setStopRequestedFor(run)
    const failed = (error: string) => {
      setStopRequestedFor((current) => (current === run ? null : current))
      setNotice({ tone: 'error', text: error })
    }
    api.stop({ agentId, workerId: worker.id }).then(
      (result) => {
        if (!result.ok) failed(result.error)
      },
      (error: unknown) => failed(error instanceof Error ? error.message : String(error)),
    )
  }
  return (
    <>
      <header className="worker-pane-bar">
        <IconButton
          label="Back to Workers"
          icon="chevronLeft"
          iconSize={16}
          size="sm"
          onClick={() => botComputerStore.open(agentId, 'preview', { kind: 'workers' })}
        />
        <WorkerDot worker={worker} />
        <h2 className="worker-pane-name">{worker.title}</h2>
        {hasAttach ? (
          <ViewToggle view={view} terminal={terminal} hintId={terminal ? undefined : hintId} />
        ) : null}
        <span className="worker-pane-state">
          {workerStatusLabel(worker)} · {workerEngineLabel(worker)}
        </span>
        <WorkerMenu
          worker={worker}
          agentId={agentId}
          runKey={runKey}
          stopButton={stopButton}
          onStop={stop}
          onServerControl={setServerControl}
          onNotice={setNotice}
        />
        <CloseButton />
      </header>
      {worker.deviceName || worker.placement ? (
        <div className="worker-pane-placement">
          <WorkerDeviceChip worker={worker} />
        </div>
      ) : null}
      <div className="worker-pane-scroll" data-view={view}>
        {view === 'terminal' && hasServerTerminal ? (
          <ServerWorkerTerminal
            agentId={agentId}
            workerId={worker.id}
            label={`Terminal for ${worker.title}`}
            screenLabel={`Terminal for Worker ${worker.title}`}
            controlRequest={serverControl}
            onControlChange={setServerControl}
            onError={(error) => setNotice(error ? { tone: 'error', text: error } : null)}
          />
        ) : view === 'terminal' && runKey ? (
          <SessionTerminal
            sessionKey={runKey}
            kind="run"
            label={`Terminal for ${worker.title}`}
            screenLabel={`Terminal for Worker ${worker.title}`}
          />
        ) : sessionKey ? (
          <SessionTranscript worker={worker} sessionKey={sessionKey} now={now} />
        ) : worker.transcript?.length ? (
          <TurnTranscript worker={worker} />
        ) : (
          <RecordTranscript worker={worker} now={now} />
        )}
      </div>
      {worker.attach && !terminal ? <TerminalHint worker={worker} id={hintId} /> : null}
      {notice ? (
        <p className="worker-pane-message" data-tone={notice.tone} role="status">
          {notice.text}
        </p>
      ) : null}
      {api && worker.capabilities.includes('steer') ? (
        <div className="worker-pane-composer">
          <Composer
            key={worker.id}
            draftKey={`worker:${agentId}:${worker.id}`}
            placeholder="Send follow-up to worker"
            compact
            running={stopButton !== 'hidden'}
            stopping={stopButton === 'stopping'}
            runningSendLabel="Send"
            disabled={false}
            onSend={(text) => {
              setNotice(null)
              void api.steer({ agentId, workerId: worker.id, text }).then((result) => {
                if (!result.ok) setNotice({ tone: 'error', text: result.error })
              })
            }}
            onAbort={stop}
          />
        </div>
      ) : null}
    </>
  )
}

const RECENT_SUBAGENTS = 6

function RecentSubagents({ agentId }: { agentId: string }) {
  const state = useAssistantState()
  const now = useNow(true, 60_000)
  const subagents = selectRecentSubagents(state, agentId).slice(0, RECENT_SUBAGENTS)
  if (subagents.length === 0) return null
  return (
    <section className="worker-pane-subagents" aria-label="Subagents">
      <h3 className="worker-section-title">Subagents</h3>
      <SubagentList subagents={subagents} now={now} label="Recent subagents" />
    </section>
  )
}

const SECTION_TITLES: Record<keyof WorkerSections, string> = {
  running: 'Running',
  finished: 'Finished',
}

function WorkerSectionList({
  agentId,
  workers,
}: {
  agentId: string
  workers: readonly WorkerView[]
}) {
  const now = useNow(true, 60_000)
  const sections = workerSections(workers, now)
  const shown = (['running', 'finished'] as const).filter((key) => sections[key].length > 0)
  if (shown.length === 0) {
    return <p className="worker-pane-empty">Workers this bot starts show up here.</p>
  }
  return shown.map((key) => (
    <section key={key} className="worker-section" aria-labelledby={`worker-section-${key}`}>
      <h3 id={`worker-section-${key}`} className="worker-section-title">
        {SECTION_TITLES[key]}
      </h3>
      <WorkerList
        agentId={agentId}
        workers={sections[key]}
        label={`${SECTION_TITLES[key]} Workers`}
      />
    </section>
  ))
}

export function WorkerPane({
  agentId,
  workers,
  workerId,
}: {
  agentId: string
  workers: readonly WorkerView[]
  workerId: string | null
}) {
  const { workers: api } = useAssistant()
  const state = useAssistantState()
  const [starting, setStarting] = useState(false)
  const agentName =
    selectAgents(state).find((candidate) => candidate.id === agentId)?.name ?? agentId
  const worker = workers.find((candidate) => candidate.id === workerId)
  return (
    <aside className="worker-pane" aria-label="Workers">
      {worker ? (
        <WorkerDetail key={worker.id} worker={worker} agentId={agentId} />
      ) : (
        <>
          <header className="worker-pane-bar">
            <h2 className="worker-pane-tab">Workers</h2>
            {api?.start ? (
              <IconButton
                label="New Worker"
                icon="plus"
                iconSize={16}
                size="sm"
                onClick={() => setStarting(true)}
              />
            ) : null}
            <CloseButton />
          </header>
          <div className="worker-pane-scroll">
            <WorkerSectionList agentId={agentId} workers={workers} />
            <RecentSubagents agentId={agentId} />
          </div>
          {api?.start ? (
            <StartWorkerDialog
              agentId={agentId}
              agentName={agentName}
              open={starting}
              onOpenChange={setStarting}
            />
          ) : null}
        </>
      )}
    </aside>
  )
}
