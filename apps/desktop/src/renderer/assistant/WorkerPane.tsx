import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import * as RadioGroup from '@radix-ui/react-radio-group'
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import type { WorkerTurn, WorkerView } from '@chaeyn/maru-jobs'
import type { WorkersControlResult } from '../../shared/jobs'
import type { SessionKey } from '../../shared/runs'
import { requestRunControl } from '../runs/controlRequests'
import { SessionTerminal } from '../runs/SessionTerminal'
import { useRuns } from '../runs/useRuns'
import { botComputerStore } from './botComputerModel'
import { Composer } from './Composer'
import { useAssistant, useAssistantState, useNow, usePortalContainer } from './context'
import { formatDuration } from './format'
import { Icon } from './icons'
import { selectSessionTimeline } from './store'
import { StatusMark } from './Subagents'
import { Thread } from './Thread'
import { IconButton } from './ui'
import { stepIcon } from './work'
import { WorkerDot, WorkerList } from './WorkerRows'
import { workerRunKey } from './workerRun'
import {
  pickWorkerView,
  setWorkerViewMode,
  useWorkerViewMode,
  type WorkerViewMode,
} from './workerViewMode'
import {
  isLiveWorker,
  workerElapsedMs,
  workerEngineLabel,
  workerSessionKey,
  workerStatusLabel,
} from './workerView'
import './workers.css'

const Markdown = lazy(() => import('./Markdown').then((mod) => ({ default: mod.Markdown })))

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

/** Every control lives in this one menu, so the pane keeps a single header row. */
function WorkerMenu({
  worker,
  agentId,
  runKey,
  onNotice,
}: {
  worker: WorkerView
  agentId: string
  runKey: SessionKey | null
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
  /**
   * Shows the Worker's terminal in this pane and asks it for the keyboard.
   * Without a Maru run for it (a host that is not a Workspaces location), the
   * attach command is the way in.
   */
  const takeControl = async () => {
    if (!api) return
    onNotice(null)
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
  /** Hands the keyboard back: the pane goes back to watching and the Worker hears release. */
  const release = async () => {
    if (!api) return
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
          {api && can('stop') && isLiveWorker(worker) ? (
            <DropdownMenu.Item
              className="menu-item"
              data-variant="danger"
              onSelect={() => void run(() => api.stop(target))}
            >
              <Icon name="stop" />
              Stop
            </DropdownMenu.Item>
          ) : null}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

/** What a Worker without its own session reported: its instruction, how long it ran, its output. */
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

function TurnRow({ turn, live }: { turn: WorkerTurn; live: boolean }) {
  if (turn.kind === 'tool') {
    return (
      <ul className="step-list worker-steps">
        <li className="step" data-status={turn.status ?? (live ? 'running' : 'done')}>
          <div className="step-row">
            <Icon name={stepIcon(turn.tool.toLowerCase())} size={14} />
            <span className="step-title">{turn.title}</span>
            <StatusMark status={turn.status ?? (live ? 'running' : 'done')} />
          </div>
        </li>
      </ul>
    )
  }
  return (
    <div className="message" data-role={turn.kind}>
      <div className="bubble">
        {turn.kind === 'user' ? (
          <p className="plain-text">{turn.text}</p>
        ) : (
          <Suspense fallback={<p className="plain-text">{turn.text}</p>}>
            <Markdown text={turn.text} />
          </Suspense>
        )}
      </div>
    </div>
  )
}

/** A terminal Worker's conversation as its agent recorded it: prompts, replies, tool calls. */
function TurnTranscript({
  worker,
  turns,
  now,
}: {
  worker: WorkerView
  turns: readonly WorkerTurn[]
  now: number
}) {
  const live = isLiveWorker(worker)
  return (
    <div
      className="thread worker-transcript"
      role="log"
      aria-label={`${worker.title} conversation`}
    >
      {turns[0]?.kind === 'user' ? null : (
        <TurnRow turn={{ kind: 'user', text: worker.instruction ?? worker.title }} live={live} />
      )}
      {turns.map((turn, index) => (
        <TurnRow key={index} turn={turn} live={live} />
      ))}
      <p className="worker-transcript-worked">{workedLine(worker, now)}</p>
    </div>
  )
}

const VIEW_LABELS: Record<WorkerViewMode, string> = {
  conversation: 'Conversation',
  terminal: 'Terminal',
}

/** Conversation or Terminal for a Worker that runs in tmux; a view it lacks is disabled. */
function ViewToggle({
  view,
  available,
}: {
  view: WorkerViewMode
  available: Readonly<Record<WorkerViewMode, boolean>>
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
      {(['conversation', 'terminal'] as const).map((mode) => (
        <RadioGroup.Item key={mode} value={mode} className="segment" disabled={!available[mode]}>
          {VIEW_LABELS[mode]}
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  )
}

/** A Gateway subagent Worker's own conversation, read like any chat and refreshed as it updates. */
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

/** A terminal Worker looks up the Maru run that shows its tmux window. */
function AttachedWorkerDetail({ worker, agentId }: { worker: WorkerView; agentId: string }) {
  const { listing } = useRuns()
  return (
    <WorkerDetailView worker={worker} agentId={agentId} runKey={workerRunKey(listing, worker.id)} />
  )
}

function WorkerDetail({ worker, agentId }: { worker: WorkerView; agentId: string }) {
  return worker.attach ? (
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
  const preferred = useWorkerViewMode()
  const sessionKey = workerSessionKey(worker)
  const available = {
    conversation: !worker.attach || Boolean(worker.transcript?.length),
    terminal: runKey !== null,
  }
  const view = worker.attach ? pickWorkerView(preferred, available) : 'conversation'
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
        {worker.attach ? <ViewToggle view={view} available={available} /> : null}
        <span className="worker-pane-state">
          {workerStatusLabel(worker)} · {workerEngineLabel(worker)}
        </span>
        <WorkerMenu worker={worker} agentId={agentId} runKey={runKey} onNotice={setNotice} />
        <CloseButton />
      </header>
      <div className="worker-pane-scroll" data-view={view}>
        {view === 'terminal' && runKey ? (
          <SessionTerminal
            sessionKey={runKey}
            kind="run"
            label={`Terminal for ${worker.title}`}
            screenLabel={`Terminal for Worker ${worker.title}`}
          />
        ) : sessionKey ? (
          <SessionTranscript worker={worker} sessionKey={sessionKey} now={now} />
        ) : worker.transcript?.length ? (
          <TurnTranscript worker={worker} turns={worker.transcript} now={now} />
        ) : (
          <RecordTranscript worker={worker} now={now} />
        )}
      </div>
      {notice ? (
        <p className="worker-pane-message" data-tone={notice.tone} role="status">
          {notice.text}
        </p>
      ) : null}
      {api && worker.capabilities.includes('steer') ? (
        <div className="worker-pane-composer">
          <Composer
            key={worker.id}
            placeholder="Send follow-up to worker"
            compact
            running={false}
            disabled={false}
            onSend={(text) => {
              setNotice(null)
              void api.steer({ agentId, workerId: worker.id, text }).then((result) => {
                if (!result.ok) setNotice({ tone: 'error', text: result.error })
              })
            }}
            onAbort={() => undefined}
          />
        </div>
      ) : null}
    </>
  )
}

/**
 * The bot's Workers in the conversation's second column: the list, or one
 * Worker's own conversation with a follow-up composer. One header row.
 */
export function WorkerPane({
  agentId,
  workers,
  workerId,
}: {
  agentId: string
  workers: readonly WorkerView[]
  workerId: string | null
}) {
  const worker = workers.find((candidate) => candidate.id === workerId)
  return (
    <aside className="worker-pane" aria-label="Workers">
      {worker ? (
        <WorkerDetail key={worker.id} worker={worker} agentId={agentId} />
      ) : (
        <>
          <header className="worker-pane-bar">
            <h2 className="worker-pane-tab">Workers</h2>
            <CloseButton />
          </header>
          <div className="worker-pane-scroll">
            {workers.length > 0 ? (
              <WorkerList agentId={agentId} workers={workers} label="Workers for this bot" />
            ) : (
              <p className="worker-pane-empty">Workers this bot starts show up here.</p>
            )}
          </div>
        </>
      )}
    </aside>
  )
}
