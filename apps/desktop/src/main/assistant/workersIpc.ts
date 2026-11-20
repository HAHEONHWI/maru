import type { IpcMain } from 'electron'
import { WORKERS_CHANNELS, type WorkersListInput, type WorkersSnapshot } from '../../shared/jobs'
import { dismissWorkerLocally } from './jobs'
import type { ServerWorkers } from '../server/workers'
import type { AssistantService } from './service'

type WorkersService = Pick<
  AssistantService,
  | 'loadWorkers'
  | 'steerWorker'
  | 'stopWorker'
  | 'releaseWorker'
  | 'rerunWorker'
  | 'takeControlWorker'
>

const WATCH_INTERVAL_MS = 3000

export type ServerWorkersRoute = {
  owns(agentId: string): boolean
  workers: ServerWorkers
}

function parseWorkersList(raw: unknown): WorkersListInput | null {
  if (typeof raw !== 'object' || raw === null) return null
  const value = raw as Record<string, unknown>
  if (typeof value.agentId !== 'string' || value.agentId === '') return null
  if (value.sessionKey !== undefined && typeof value.sessionKey !== 'string') return null
  return {
    agentId: value.agentId,
    ...(typeof value.sessionKey === 'string' && value.sessionKey !== ''
      ? { sessionKey: value.sessionKey }
      : {}),
  }
}

function parseWorkerTarget(raw: unknown): { agentId: string; workerId: string } | null {
  if (typeof raw !== 'object' || raw === null) return null
  const value = raw as Record<string, unknown>
  if (typeof value.agentId !== 'string' || value.agentId === '') return null
  const workerId = value.workerId
  if (typeof workerId !== 'string' || workerId === '') return null
  return { agentId: value.agentId, workerId }
}

/**
 * Workers IPC (spec 0021): list, watch, and the controls that reach each worker.
 * Each watch has its own id, so one window can follow several bots and a push
 * only ever reaches the subscriber that asked for it.
 */
export function registerWorkersIpc(
  ipc: Pick<IpcMain, 'handle' | 'on'>,
  service: WorkersService,
  server?: ServerWorkersRoute,
) {
  const watches = new Map<string, { stop: () => void }>()
  const serverFor = (agentId: string): ServerWorkers | null =>
    server?.owns(agentId) ? server.workers : null

  ipc.handle(WORKERS_CHANNELS.list, (_event, raw: unknown) => {
    const input = parseWorkersList(raw)
    if (input) {
      const workers = serverFor(input.agentId)
      if (workers) return workers.snapshot(input.agentId, input.sessionKey ?? null)
    }
    return input
      ? service.loadWorkers(input)
      : {
          agentId: '',
          sessionKey: null,
          workers: [],
          gaps: [],
          fetchedAt: Date.now(),
          error: 'Select an agent to view workers.',
        }
  })

  ipc.handle(WORKERS_CHANNELS.watch, (event, raw: unknown) => {
    const input = parseWorkersList(raw)
    const watchId = (raw as { watchId?: unknown } | null)?.watchId
    if (!input || typeof watchId !== 'string' || watchId === '') {
      return { ok: false as const, error: 'Invalid workers watch request' }
    }
    const webContents = event.sender
    const key = `${String(webContents.id)}:${watchId}`
    watches.get(key)?.stop()
    let stopped = false
    let lastSent: string | null = null
    const send = (snapshot: WorkersSnapshot) => {
      if (stopped || webContents.isDestroyed()) return
      const content = JSON.stringify({ ...snapshot, fetchedAt: 0 })
      if (content === lastSent) return
      lastSent = content
      webContents.send(WORKERS_CHANNELS.watchPush, { watchId, snapshot })
    }
    const workers = serverFor(input.agentId)
    if (workers) {
      const unwatch = workers.watch(input.agentId, input.sessionKey ?? null, send)
      const stop = () => {
        stopped = true
        unwatch()
        watches.delete(key)
      }
      watches.set(key, { stop })
      webContents.once('destroyed', stop)
      return { ok: true as const }
    }
    const push = () => {
      void service.loadWorkers(input).then(send)
    }
    push()
    const timer = setInterval(push, WATCH_INTERVAL_MS)
    const stop = () => {
      stopped = true
      clearInterval(timer)
      watches.delete(key)
    }
    watches.set(key, { stop })
    webContents.once('destroyed', stop)
    return { ok: true as const }
  })

  ipc.on(WORKERS_CHANNELS.watchStop, (event, watchId: unknown) => {
    watches.get(`${String(event.sender.id)}:${String(watchId)}`)?.stop()
  })

  ipc.handle(WORKERS_CHANNELS.dismiss, (_event, raw: unknown) => {
    const target = parseWorkerTarget(raw)
    if (!target) return { ok: false as const, error: 'Invalid dismiss' }
    const workers = serverFor(target.agentId)
    if (workers) return workers.dismiss(target)
    dismissWorkerLocally(target.agentId, target.workerId)
    return { ok: true as const }
  })

  ipc.handle(WORKERS_CHANNELS.steer, (_event, raw: unknown) => {
    const target = parseWorkerTarget(raw)
    const text = (raw as { text?: unknown } | null)?.text
    if (!target || typeof text !== 'string') return { ok: false as const, error: 'Invalid steer' }
    const workers = serverFor(target.agentId)
    if (workers) return workers.steer({ ...target, text })
    return service.steerWorker({ ...target, text })
  })

  ipc.handle(WORKERS_CHANNELS.stop, (_event, raw: unknown) => {
    const target = parseWorkerTarget(raw)
    if (!target) return { ok: false as const, error: 'Invalid stop' }
    return serverFor(target.agentId)?.stop(target) ?? service.stopWorker(target)
  })

  ipc.handle(WORKERS_CHANNELS.takeControl, (_event, raw: unknown) => {
    const target = parseWorkerTarget(raw)
    return target
      ? service.takeControlWorker(target)
      : { ok: false as const, error: 'Invalid take control' }
  })

  ipc.handle(WORKERS_CHANNELS.release, (_event, raw: unknown) => {
    const target = parseWorkerTarget(raw)
    return target ? service.releaseWorker(target) : { ok: false as const, error: 'Invalid release' }
  })

  ipc.handle(WORKERS_CHANNELS.rerun, (_event, raw: unknown) => {
    const target = parseWorkerTarget(raw)
    if (!target) return { ok: false as const, error: 'Invalid rerun' }
    return serverFor(target.agentId)?.rerun(target) ?? service.rerunWorker(target)
  })
}
