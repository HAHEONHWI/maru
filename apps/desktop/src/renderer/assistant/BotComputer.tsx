import { useEffect, useState } from 'react'
import type { WorkerView } from '@chaeyn/maru-jobs'
import type { Agent } from '../../shared/assistant'
import type { RunControl } from '../../shared/runs'
import { WatchingPill } from '../workspace/WatchingPill'
import { getWorkspaceState, openUrlInPane, setMaximizedPane } from '../workspace/workspaceStore'
import {
  botComputerStore,
  isComputerActive,
  useBotComputerStore,
  type BotComputer,
} from './botComputerModel'
import { useAssistant, useAssistantState } from './context'
import { formatDuration } from './format'
import { Icon } from './icons'
import { IconButton } from './ui'
import { WorkerPane } from './WorkerPane'
import './bot-computer.css'

const KIND_LABEL = { browser: 'Browser', desktop: 'Desktop', terminal: 'Terminal' } as const

function meta(computer: BotComputer, now: number): string {
  if (computer.source === 'worker') {
    const { worker } = computer
    const elapsed = formatDuration(Math.max(0, now - Date.parse(worker.startedAt)))
    return `${worker.where.label} · ${worker.kind} · ${worker.status} · ${elapsed}`
  }
  const time = computer.live ? formatDuration(Math.max(0, now - computer.startedAt)) : 'last used'
  return `${computer.where} · ${KIND_LABEL[computer.kind]} · ${time}`
}

function title(computer: BotComputer): string {
  return computer.source === 'worker' ? computer.worker.title : computer.what
}

/** The latest frame: a screenshot the bot posted, else the tool's text output. */
function Screen({ computer }: { computer: BotComputer }) {
  if (computer.source === 'worker') {
    return <pre className="bot-computer-output">{computer.worker.progress ?? 'No output yet.'}</pre>
  }
  return (
    <>
      {computer.url ? (
        <p className="bot-computer-url">
          <Icon name="globe" size={12} />
          <span>{computer.url}</span>
        </p>
      ) : null}
      {computer.imageUrl ? (
        <img
          className="bot-computer-frame"
          src={computer.imageUrl}
          alt={`Latest screen: ${computer.what}`}
        />
      ) : null}
      {computer.output ? <pre className="bot-computer-output">{computer.output}</pre> : null}
      {!computer.imageUrl && !computer.output ? (
        <p className="bot-computer-empty">No screen yet.</p>
      ) : null}
    </>
  )
}

/** Status level: a quiet icon on the title chip while the bot's computer is in use. */
export function BotComputerStatus({ agent }: { agent: Agent }) {
  const state = useAssistantState()
  const { view, workers } = useBotComputerStore()
  const active = isComputerActive(agent, Object.values(state.runs), workers[agent.id] ?? [])
  if (!active) return null
  const open = view?.agentId === agent.id
  return (
    <IconButton
      label={open ? 'Hide computer' : 'Computer in use · Show preview'}
      icon="computer"
      iconSize={16}
      className="icon-button bot-computer-status"
      aria-pressed={open}
      onClick={() => botComputerStore.togglePreview(agent.id)}
    />
  )
}

/** Small roster mark next to the avatar status dot. */
export function BotComputerMark({ agent }: { agent: Agent }) {
  const state = useAssistantState()
  const { workers } = useBotComputerStore()
  if (!isComputerActive(agent, Object.values(state.runs), workers[agent.id] ?? [])) return null
  return (
    <span className="bot-computer-mark" role="img" aria-label="Computer in use">
      <Icon name="computer" size={10} />
    </span>
  )
}

/** Preview level: the pinned second column beside the chat. Workers keep their own pane. */
export function BotComputerPreview({
  computer,
  agentId,
  now,
}: {
  computer: BotComputer
  agentId: string
  now: number
}) {
  const expand = () =>
    botComputerStore.open(
      agentId,
      'takeover',
      computer.source === 'worker' ? computer.worker.id : null,
    )
  if (computer.source === 'worker') {
    return (
      <WorkerPane
        worker={computer.worker}
        agentId={agentId}
        now={now}
        onClose={() => botComputerStore.close()}
        onExpand={expand}
      />
    )
  }
  return (
    <aside className="worker-pane bot-computer-pane" aria-label={`Computer: ${computer.what}`}>
      <header className="worker-pane-header">
        <div>
          <p className="worker-pane-kicker">Computer</p>
          <h2 className="worker-pane-title">{computer.what}</h2>
          <p className="worker-pane-meta">{meta(computer, now)}</p>
        </div>
        <div className="worker-pane-header-actions">
          <IconButton label="Full screen" icon="maximize" iconSize={16} onClick={expand} />
          <IconButton
            label="Close computer"
            icon="close"
            iconSize={16}
            onClick={() => botComputerStore.close()}
          />
        </div>
      </header>
      <section className="worker-pane-body">
        <Screen computer={computer} />
      </section>
    </aside>
  )
}

function useWorkerControl(agentId: string, worker: WorkerView | null) {
  const { workers } = useAssistant()
  const [error, setError] = useState<string | null>(null)
  const can = (cap: WorkerView['capabilities'][number]) =>
    Boolean(workers && worker?.capabilities.includes(cap))
  const request = async (next: RunControl): Promise<RunControl> => {
    if (!workers || !worker) return next === 'control' ? 'watching' : 'control'
    setError(null)
    const input = { agentId, workerId: worker.id }
    const result = await (next === 'control' ? workers.takeControl(input) : workers.release(input))
    if (result.ok) return next
    setError(result.error)
    return next === 'control' ? 'watching' : 'control'
  }
  return { controllable: can('takeControl'), canSteer: can('steer'), request, error, setError }
}

/**
 * Takeover level: full-screen view of the same frame. Take control uses the
 * Worker's own take-control / release (and steer) path; a browser frame hands
 * over to a maximized browser pane. Neither adds an action path that skips
 * the existing approval gates. Esc returns to the preview.
 */
export function BotComputerTakeover({
  computer,
  agentId,
  now,
}: {
  computer: BotComputer
  agentId: string
  now: number
}) {
  const { workers } = useAssistant()
  const worker = computer.source === 'worker' ? computer.worker : null
  const control = useWorkerControl(agentId, worker)
  const [mode, setMode] = useState<RunControl>('watching')
  const [steer, setSteer] = useState('')
  const url = computer.source === 'tool' ? computer.url : (worker?.links?.url ?? null)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      botComputerStore.exitTakeover()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  const openInBrowserPane = () => {
    if (!url) return
    openUrlInPane(url)
    setMaximizedPane(getWorkspaceState().focusedPaneId)
    botComputerStore.close()
  }

  return (
    <div
      className="bot-computer-takeover"
      role="dialog"
      aria-modal="true"
      aria-label={`Computer: ${title(computer)}`}
    >
      <header className="bot-computer-takeover-bar">
        <Icon name="computer" size={16} />
        <div className="bot-computer-takeover-text">
          <span className="bot-computer-takeover-title">{title(computer)}</span>
          <span className="bot-computer-takeover-meta">{meta(computer, now)}</span>
        </div>
        {url && computer.source === 'tool' && computer.kind === 'browser' ? (
          <button type="button" className="link-button" onClick={openInBrowserPane}>
            Open in browser pane
          </button>
        ) : null}
        <IconButton
          label="Exit full screen (Esc)"
          icon="restore"
          iconSize={16}
          onClick={() => botComputerStore.exitTakeover()}
        />
      </header>
      <div className="bot-computer-takeover-stage">
        <Screen computer={computer} />
        {mode === 'control' && worker && control.canSteer && workers ? (
          <form
            className="worker-pane-steer"
            onSubmit={(event) => {
              event.preventDefault()
              const text = steer.trim()
              if (!text) return
              void workers.steer({ agentId, workerId: worker.id, text }).then((result) => {
                if (result.ok) setSteer('')
                else control.setError(result.error)
              })
            }}
          >
            <input
              value={steer}
              onChange={(event) => setSteer(event.target.value)}
              placeholder="Type to the worker…"
              aria-label="Send input to the worker"
            />
            <button type="submit" className="link-button" disabled={!steer.trim()}>
              Send
            </button>
          </form>
        ) : null}
        {control.error ? <p className="worker-pane-error">{control.error}</p> : null}
        {control.controllable ? (
          <WatchingPill control={mode} request={control.request} onChange={setMode} />
        ) : (
          <p className="bot-computer-note">Watching. Actions still go through your approvals.</p>
        )}
      </div>
    </div>
  )
}
