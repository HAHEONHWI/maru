import type { WorkerView } from '@chaeyn/maru-jobs'
import { botComputerStore, focusedWorkerId, useBotComputerStore } from './botComputerModel'
import { useAssistantState, useNow } from './context'
import { formatAgo } from './format'
import { Icon } from './icons'
import { SubagentDot } from './Subagents'
import {
  isLiveWorker,
  workerEngineLabel,
  workerActivityLine,
  workerGroupLabel,
  workerSessionKey,
  workerStatusLabel,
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

function WorkerRow({
  worker,
  now,
  selected,
  onSelect,
}: {
  worker: WorkerView
  now: number
  selected: boolean
  onSelect(): void
}) {
  const engine = workerEngineLabel(worker, useWorkerModel(worker))
  const when = formatAgo(Date.parse(worker.updatedAt), now)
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
}: {
  agentId: string
  workers: readonly WorkerView[]
  label: string
}) {
  const now = useNow(true, 30_000)
  const { view } = useBotComputerStore()
  const selectedId = view?.agentId === agentId ? focusedWorkerId(view) : null
  return (
    <ul className="worker-list" aria-label={label}>
      {workers.map((worker) => (
        <WorkerRow
          key={worker.id}
          worker={worker}
          now={now}
          selected={worker.id === selectedId}
          onSelect={() =>
            botComputerStore.open(agentId, 'preview', { kind: 'worker', workerId: worker.id })
          }
        />
      ))}
    </ul>
  )
}

/** "Running 2 Workers" / "Ran 3 Workers" under the bot's reply in the turn that started them. */
export function WorkerGroup({
  agentId,
  workers,
}: {
  agentId: string
  workers: readonly WorkerView[]
}) {
  return (
    <section className="worker-group">
      <p className="worker-group-title">
        <Icon name="subagents" size={14} />
        {workerGroupLabel(workers)}
      </p>
      <WorkerList agentId={agentId} workers={workers} label="Workers" />
    </section>
  )
}
