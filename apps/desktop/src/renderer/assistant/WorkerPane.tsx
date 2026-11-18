import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useEffect, useMemo, useState } from 'react'
import type { WorkerView } from '@chaeyn/maru-jobs'
import type { WorkersControlResult } from '../../shared/jobs'
import { requestRunControl } from '../runs/controlRequests'
import { openSessionInPane } from '../workspace/workspaceStore'
import { botComputerStore } from './botComputerModel'
import { Composer } from './Composer'
import { useAssistant, useAssistantState, useNow, usePortalContainer } from './context'
import { formatDuration } from './format'
import { Icon } from './icons'
import { selectSessionTimeline } from './store'
import { Thread } from './Thread'
import { IconButton } from './ui'
import { WorkerDot, WorkerList } from './WorkerRows'
import { findWorkerRun } from './workerRun'
import {
  isLiveWorker,
  workerElapsedMs,
  workerEngineLabel,
  workerSessionKey,
  workerStatusLabel,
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

/** Every control lives in this one menu, so the pane keeps a single header row. */
function WorkerMenu({
  worker,
  agentId,
  onNotice,
}: {
  worker: WorkerView
  agentId: string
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
   * Opens the Worker's terminal in a pane and asks for the keyboard. Without a
   * Maru run for it (a host that is not a Workspaces location), the attach
   * command is the way in.
   */
  const takeControl = async () => {
    if (!api) return
    onNotice(null)
    const result = await api.takeControl(target)
    if (!result.ok) {
      onNotice({ tone: 'error', text: result.error })
      return
    }
    const key = await findWorkerRun(worker.id)
    if (key) {
      requestRunControl(key, 'control')
      openSessionInPane(key)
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
    const key = await findWorkerRun(worker.id)
    if (key) requestRunControl(key, 'watching')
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

function WorkerDetail({ worker, agentId }: { worker: WorkerView; agentId: string }) {
  const { workers: api } = useAssistant()
  const now = useNow(isLiveWorker(worker), 1000)
  const [notice, setNotice] = useState<Notice | null>(null)
  const sessionKey = workerSessionKey(worker)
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
        <span className="worker-pane-state">{workerStatusLabel(worker)}</span>
        <WorkerMenu worker={worker} agentId={agentId} onNotice={setNotice} />
        <CloseButton />
      </header>
      <div className="worker-pane-scroll">
        {sessionKey ? (
          <SessionTranscript worker={worker} sessionKey={sessionKey} now={now} />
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
