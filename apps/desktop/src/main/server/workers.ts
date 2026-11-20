import { randomUUID } from 'node:crypto'
import type { EventFrame, MethodName, Params, Result, Worker } from '@chaeyn/maru-protocol'
import type {
  WorkerCapability,
  WorkerStatus,
  WorkerView,
  WorkersControlResult,
  WorkersSnapshot,
} from '../../shared/jobs'

export type ServerWorkersDeps = {
  call<M extends MethodName>(method: M, params: Params<M>): Promise<Result<M>>
  connected(): boolean
  log?: (message: string) => void
  newId?: () => string
}

type Target = { agentId: string; workerId: string }

export type ServerWorkers = {
  snapshot(agentId: string, sessionKey: string | null): WorkersSnapshot
  watch(
    agentId: string,
    sessionKey: string | null,
    listener: (snapshot: WorkersSnapshot) => void,
  ): () => void
  apply(frame: EventFrame): void
  resume(): void
  steer(input: Target & { text: string }): Promise<WorkersControlResult>
  stop(input: Target): Promise<WorkersControlResult>
  rerun(input: Target): Promise<WorkersControlResult>
  dismiss(input: Target): Promise<WorkersControlResult>
}

const STATUSES: Record<Worker['status'], WorkerStatus> = {
  queued: 'queued',
  running: 'running',
  waiting: 'waiting',
  blocked: 'blocked',
  done: 'done',
  failed: 'failed',
  cancelled: 'cancelled',
  stale: 'stale',
  'needs-input': 'waiting',
}

const CAPABILITIES: Partial<Record<Worker['capabilities'][number], WorkerCapability>> = {
  steer: 'steer',
  stop: 'stop',
  rerun: 'rerun',
}

const ENDED = new Set<Worker['status']>(['done', 'failed', 'cancelled', 'stale'])

export function toWorkerView(worker: Worker): WorkerView {
  const live = !ENDED.has(worker.status)
  const line = live ? (worker.activity ?? worker.progress) : (worker.progress ?? worker.activity)
  const cloud = worker.kind === 'cloud-agent' || worker.kind === 'ci' || worker.kind === 'pr'
  return {
    version: 1,
    id: worker.id,
    title: worker.title,
    kind: worker.kind,
    where: { kind: cloud ? 'cloud' : 'unknown', label: 'Maru Server' },
    status: STATUSES[worker.status],
    startedAt: worker.startedAt,
    updatedAt: worker.updatedAt,
    ...(line ? { progress: line } : {}),
    instruction: worker.prompt,
    ...(worker.engine ? { engine: worker.engine } : {}),
    ...(worker.links ? { links: worker.links } : {}),
    agentId: worker.bot,
    source: 'record',
    stale: worker.status === 'stale',
    capabilities: worker.capabilities.flatMap((capability) => {
      const mapped = CAPABILITIES[capability]
      return mapped ? [mapped] : []
    }),
    seen: worker.seen,
    stopRequested: worker.stopRequested,
  }
}

function failure(error: unknown): WorkersControlResult {
  return { ok: false, error: error instanceof Error ? error.message : String(error) }
}

export function createServerWorkers(deps: ServerWorkersDeps): ServerWorkers {
  const newId = deps.newId ?? randomUUID
  const rows = new Map<string, Worker>()
  const loaded = new Set<string>()
  const loading = new Map<string, number>()
  let tickets = 0
  const listeners = new Map<string, Set<(snapshot: WorkersSnapshot) => void>>()
  const watched = new Map<(snapshot: WorkersSnapshot) => void, string | null>()

  const snapshot = (agentId: string, sessionKey: string | null): WorkersSnapshot => ({
    agentId,
    sessionKey,
    workers: [...rows.values()].filter((worker) => worker.bot === agentId).map(toWorkerView),
    gaps: [],
    fetchedAt: Date.now(),
  })

  const emit = (bot: string) => {
    for (const listener of listeners.get(bot) ?? []) {
      listener(snapshot(bot, watched.get(listener) ?? null))
    }
  }

  const load = (bot: string) => {
    if (!deps.connected()) return
    tickets += 1
    const ticket = tickets
    loading.set(bot, ticket)
    deps.call('worker.list', { bot }).then(
      (result) => {
        if (loading.get(bot) !== ticket) return
        loading.delete(bot)
        for (const [id, worker] of rows) if (worker.bot === bot) rows.delete(id)
        for (const worker of result.workers) rows.set(worker.id, worker)
        loaded.add(bot)
        emit(bot)
      },
      (error: unknown) => {
        if (loading.get(bot) === ticket) loading.delete(bot)
        deps.log?.(
          `worker.list for ${bot} failed: ${error instanceof Error ? error.message : String(error)}`,
        )
      },
    )
  }

  const upsert = (worker: Worker) => {
    rows.set(worker.id, worker)
    emit(worker.bot)
  }

  const control = async (run: () => Promise<unknown>): Promise<WorkersControlResult> => {
    try {
      await run()
      return { ok: true }
    } catch (error) {
      return failure(error)
    }
  }

  const owned = (target: Target): Worker | null => {
    const worker = rows.get(target.workerId)
    return worker && worker.bot === target.agentId ? worker : null
  }

  const act = (
    target: Target,
    run: (worker: Worker) => Promise<unknown>,
  ): Promise<WorkersControlResult> => {
    const worker = owned(target)
    if (!worker)
      return Promise.resolve({ ok: false, error: 'This Worker is not listed for this bot.' })
    return control(() => run(worker))
  }

  const resume = () => {
    loaded.clear()
    for (const bot of listeners.keys()) load(bot)
  }

  return {
    snapshot,
    watch(agentId, sessionKey, listener) {
      const set = listeners.get(agentId) ?? new Set()
      set.add(listener)
      listeners.set(agentId, set)
      watched.set(listener, sessionKey)
      if (loaded.has(agentId)) listener(snapshot(agentId, sessionKey))
      else if (!loading.has(agentId)) load(agentId)
      return () => {
        set.delete(listener)
        watched.delete(listener)
        if (set.size === 0) listeners.delete(agentId)
      }
    },
    apply(frame) {
      if (frame.event === 'worker') upsert(frame.data)
      else if (frame.event === 'reset') resume()
      else if (frame.event === 'bot' && frame.data.change === 'delete') {
        for (const [id, worker] of rows) if (worker.bot === frame.data.id) rows.delete(id)
        loaded.delete(frame.data.id)
      }
    },
    resume,
    steer: (input) =>
      act(input, (worker) =>
        deps.call('worker.steer', { id: worker.id, key: newId(), text: input.text }),
      ),
    stop: (input) =>
      act(input, (worker) => deps.call('worker.stop', { id: worker.id, key: newId() })),
    rerun: (input) =>
      act(input, async (worker) =>
        upsert(await deps.call('worker.rerun', { id: worker.id, key: newId() })),
      ),
    dismiss: (input) =>
      act(input, async (worker) =>
        upsert(await deps.call('worker.dismiss', { id: worker.id, key: newId() })),
      ),
  }
}
