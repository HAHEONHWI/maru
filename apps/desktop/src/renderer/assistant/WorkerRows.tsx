import type { WorkerView } from '@chaeyn/maru-jobs'
import { formatDuration } from './format'
import { Icon } from './icons'
import { liveJobCards } from './jobEvents'

function workerLine(worker: WorkerView, now: number): string {
  const elapsed = formatDuration(Math.max(0, now - Date.parse(worker.startedAt)))
  const engine = worker.kind
  const status = worker.stale ? 'stale' : worker.status
  return `Worker · ${engine} · ${worker.title} · ${status} ${elapsed}`
}

/** Inline Worker rows in the conversation (tool/command-step family). */
export function WorkerRows({
  workers,
  now,
  selectedId,
  onSelect,
}: {
  workers: readonly WorkerView[]
  now: number
  selectedId: string | null
  onSelect(workerId: string): void
}) {
  const live = liveJobCards(workers)
  if (live.length === 0) return null
  return (
    <ul className="worker-rows step-list" aria-label="Workers">
      {live.map((worker) => (
        <li key={worker.id} className="step worker-row" data-status={worker.status}>
          <button
            type="button"
            className="step-row worker-row-trigger"
            data-selected={selectedId === worker.id || undefined}
            onClick={() => onSelect(worker.id)}
          >
            <Icon name="subagents" size={14} />
            <span className="step-title">{workerLine(worker, now)}</span>
            {worker.progress ? (
              <span className="worker-row-progress">{worker.progress}</span>
            ) : null}
            <Icon name="chevronRight" size={12} />
          </button>
        </li>
      ))}
    </ul>
  )
}
