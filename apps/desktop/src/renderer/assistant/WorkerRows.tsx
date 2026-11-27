import * as Collapsible from '@radix-ui/react-collapsible'
import { useState } from 'react'
import type { WorkerView } from '../../shared/jobs'
import { botComputerStore, focusedWorkerId, useBotComputerStore } from './botComputerModel'
import { useAssistantState, useNow } from './context'
import { formatAgo, formatDuration } from './format'
import { Icon } from './icons'
import { SubagentDot } from './Subagents'
import { IconButton } from './ui'
import { useT } from '../i18n'
import {
  isLiveWorker,
  workerEngineLabel,
  workerActivityLine,
  workerElapsedMs,
  workerSessionKey,
  workerStatusLabel,
  type WorkerDock as WorkerDockState,
} from './workerView'
import './workers.css'

function useWorkerModel(worker: WorkerView): string | null {
  const state = useAssistantState()
  const key = workerSessionKey(worker)
  return key ? (state.subagents[key]?.model ?? null) : null
}

export function WorkerDot({ worker }: { worker: WorkerView }) {
  return <SubagentDot sessionKey={workerSessionKey(worker) ?? worker.id} />
}

export function WorkerDeviceChip({ worker }: { worker: WorkerView }) {
  if (!worker.deviceName && !worker.placement) return null
  const label = [worker.deviceName, worker.placement].filter(Boolean).join(' · ')
  const blocked =
    worker.status === 'waiting' &&
    Boolean(
      worker.placement &&
      (worker.placement.includes('but ') || worker.placement.includes('no device')),
    )
  return (
    <span className="worker-device-chip" data-blocked={blocked || undefined} title={label}>
      <Icon name="computer" size={11} />
      {worker.deviceName ? <span className="worker-device-name">{worker.deviceName}</span> : null}
      {worker.deviceName && worker.placement ? (
        <span className="worker-device-sep" aria-hidden="true">
          ·
        </span>
      ) : null}
      {worker.placement ? <span className="worker-device-reason">{worker.placement}</span> : null}
    </span>
  )
}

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
  const t = useT()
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
          <WorkerDeviceChip worker={worker} />
        </span>
        <span className="worker-row-meta">
          {worker.status === 'failed' ? (
            <span className="worker-row-failed">{t('work.status.failed')} · </span>
          ) : null}
          {engine} · {when}
        </span>
      </button>
    </li>
  )
}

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

function FinishedSummary({
  agentId,
  count,
  onSeen,
}: {
  agentId: string
  count: number
  onSeen(): void
}) {
  const t = useT()
  return (
    <>
      <button
        type="button"
        className="worker-dock-summary"
        onClick={() => {
          onSeen()
          botComputerStore.open(agentId, 'preview', { kind: 'workers' })
        }}
      >
        <Icon name="subagents" size={14} />
        {t('work.dock.finished', { count })}
      </button>
      <IconButton label={t('work.dismiss')} icon="close" iconSize={12} size="sm" onClick={onSeen} />
    </>
  )
}

export function WorkerDock({
  agentId,
  dock,
  onSeen,
}: {
  agentId: string
  dock: WorkerDockState
  onSeen(): void
}) {
  const t = useT()
  const [open, setOpen] = useState(true)
  if (dock.kind === 'hidden') return null
  if (dock.kind === 'finished') {
    return (
      <section className="worker-dock" data-state="finished" aria-label={t('work.dock.inChat')}>
        <FinishedSummary agentId={agentId} count={dock.finished.length} onSeen={onSeen} />
      </section>
    )
  }
  return (
    <Collapsible.Root asChild open={open} onOpenChange={setOpen}>
      <section className="worker-dock" data-state="live" aria-label={t('work.dock.inChat')}>
        <Collapsible.Trigger className="worker-dock-toggle">
          <Icon name="subagents" size={14} />
          <span className="worker-dock-title">{t('work.workers')}</span>
          <span className="worker-dock-count">
            {t('work.dock.running', { count: dock.running.length })}
          </span>
          <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} />
        </Collapsible.Trigger>
        <Collapsible.Content>
          <WorkerList
            agentId={agentId}
            workers={dock.running}
            label={t('work.workers')}
            time="elapsed"
          />
        </Collapsible.Content>
        {dock.finished.length > 0 && (
          <div className="worker-dock-finished">
            <FinishedSummary agentId={agentId} count={dock.finished.length} onSeen={onSeen} />
          </div>
        )}
      </section>
    </Collapsible.Root>
  )
}
