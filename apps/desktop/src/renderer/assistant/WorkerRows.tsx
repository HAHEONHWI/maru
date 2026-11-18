import * as Collapsible from '@radix-ui/react-collapsible'
import type { WorkerView } from '@chaeyn/maru-jobs'
import { useState } from 'react'
import { botComputerStore, focusedWorkerId, useBotComputerStore } from './botComputerModel'
import { useAssistantState, useNow } from './context'
import { formatAgo, formatDuration } from './format'
import { Icon } from './icons'
import { SubagentDot } from './Subagents'
import { IconButton } from './ui'
import {
  isLiveWorker,
  workerCountLabel,
  workerEngineLabel,
  workerActivityLine,
  workerElapsedMs,
  workerSessionKey,
  workerStatusLabel,
  type WorkerDock as WorkerDockState,
} from './workerView'
import './workers.css'

/** The model of a Worker that runs as a Gateway subagent, from the subagent the assistant tracks. */
function useWorkerModel(worker: WorkerView): string | null {
  const state = useAssistantState()
  const key = workerSessionKey(worker)
  return key ? (state.subagents[key]?.model ?? null) : null
}

export function WorkerDot({ worker }: { worker: WorkerView }) {
  return <SubagentDot sessionKey={workerSessionKey(worker) ?? worker.id} />
}

/** Rows in the Workers pane say when a Worker last updated; rows in the dock say how long it ran. */
type RowTime = 'ago' | 'elapsed'

function WorkerRow({
  worker,
  now,
  time,
  selected,
  onSelect,
}: {
  worker: WorkerView
  now: number
  time: RowTime
  selected: boolean
  onSelect(): void
}) {
  const engine = workerEngineLabel(worker, useWorkerModel(worker))
  const when =
    time === 'elapsed'
      ? formatDuration(workerElapsedMs(worker, now))
      : formatAgo(Date.parse(worker.updatedAt), now)
  const live = isLiveWorker(worker)
  const line = workerActivityLine(worker) ?? (live ? null : workerStatusLabel(worker))
  return (
    <li>
      <button
        type="button"
        className="worker-row"
        data-live={live || undefined}
        data-status={worker.status}
        aria-current={selected || undefined}
        onClick={onSelect}
      >
        <WorkerDot worker={worker} />
        <span className="worker-row-text">
          <span className="worker-row-title">{worker.title}</span>
          {line ? <span className="worker-row-result">{line}</span> : null}
        </span>
        <span className="worker-row-meta">
          {worker.status === 'failed' ? <span className="worker-row-failed">Failed · </span> : null}
          {engine} · {when}
        </span>
      </button>
    </li>
  )
}

/** One compact row per Worker; a row opens that Worker in the bot's Workers pane. */
export function WorkerList({
  agentId,
  workers,
  label,
  time = 'ago',
}: {
  agentId: string
  workers: readonly WorkerView[]
  label: string
  time?: RowTime
}) {
  const now = useNow(true, time === 'elapsed' ? 1000 : 30_000)
  const { view } = useBotComputerStore()
  const selectedId = view?.agentId === agentId ? focusedWorkerId(view) : null
  return (
    <ul className="worker-list" aria-label={label}>
      {workers.map((worker) => (
        <WorkerRow
          key={worker.id}
          worker={worker}
          now={now}
          time={time}
          selected={worker.id === selectedId}
          onSelect={() =>
            botComputerStore.open(agentId, 'preview', { kind: 'worker', workerId: worker.id })
          }
        />
      ))}
    </ul>
  )
}

/**
 * The chat's one Worker list, pinned above the composer: running Workers,
 * then the ones that finished since the owner last saw it. With none running
 * it folds to "N Workers finished", which opens the Workers pane or dismisses.
 */
export function WorkerDock({
  agentId,
  dock,
  onSeen,
}: {
  agentId: string
  dock: WorkerDockState
  onSeen(): void
}) {
  const [open, setOpen] = useState(true)
  if (dock.kind === 'hidden') return null
  if (dock.kind === 'finished') {
    return (
      <section className="worker-dock" data-state="finished" aria-label="Workers in this chat">
        <button
          type="button"
          className="worker-dock-summary"
          onClick={() => {
            onSeen()
            botComputerStore.open(agentId, 'preview', { kind: 'workers' })
          }}
        >
          <Icon name="subagents" size={14} />
          {workerCountLabel(dock.finished.length)} finished
        </button>
        <IconButton label="Dismiss" icon="close" iconSize={12} size="sm" onClick={onSeen} />
      </section>
    )
  }
  return (
    <Collapsible.Root asChild open={open} onOpenChange={setOpen}>
      <section className="worker-dock" data-state="live" aria-label="Workers in this chat">
        <Collapsible.Trigger className="worker-dock-toggle">
          <Icon name="subagents" size={14} />
          <span className="worker-dock-title">Workers</span>
          <span className="worker-dock-count">{dock.running.length} running</span>
          <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} />
        </Collapsible.Trigger>
        <Collapsible.Content>
          <WorkerList
            agentId={agentId}
            workers={[...dock.running, ...dock.finished]}
            label="Workers"
            time="elapsed"
          />
        </Collapsible.Content>
      </section>
    </Collapsible.Root>
  )
}
