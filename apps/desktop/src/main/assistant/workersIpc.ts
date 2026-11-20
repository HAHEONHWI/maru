import type { IpcMain } from 'electron'
import { WORKERS_CHANNELS, type WorkersSnapshot } from '../../shared/jobs'
import type { ServerWorkers } from '../server/workers'

function parseWorkersList(raw: unknown): { agentId: string; sessionKey?: string } | null {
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

export function registerWorkersIpc(ipc: Pick<IpcMain, 'handle' | 'on'>, workers: ServerWorkers) {
  const watches = new Map<string, () => void>()

  ipc.handle(WORKERS_CHANNELS.list, (_event, raw: unknown) => {
    const input = parseWorkersList(raw)
    if (input) return workers.snapshot(input.agentId, input.sessionKey ?? null)
    return {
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
    watches.get(key)?.()
    let stopped = false
    let lastSent: string | null = null
    const send = (snapshot: WorkersSnapshot) => {
      if (stopped || webContents.isDestroyed()) return
      const content = JSON.stringify({ ...snapshot, fetchedAt: 0 })
      if (content === lastSent) return
      lastSent = content
      webContents.send(WORKERS_CHANNELS.watchPush, { watchId, snapshot })
    }
    const unwatch = workers.watch(input.agentId, input.sessionKey ?? null, send)
    const stop = () => {
      stopped = true
      unwatch()
      watches.delete(key)
    }
    watches.set(key, stop)
    webContents.once('destroyed', stop)
    return { ok: true as const }
  })
  ipc.on(WORKERS_CHANNELS.watchStop, (event, watchId: unknown) => {
    watches.get(`${String(event.sender.id)}:${String(watchId)}`)?.()
  })
  ipc.handle(WORKERS_CHANNELS.dismiss, (_event, raw: unknown) => {
    const target = parseWorkerTarget(raw)
    return target ? workers.dismiss(target) : { ok: false as const, error: 'Invalid dismiss' }
  })
  ipc.handle(WORKERS_CHANNELS.steer, (_event, raw: unknown) => {
    const target = parseWorkerTarget(raw)
    const text = (raw as { text?: unknown } | null)?.text
    if (!target || typeof text !== 'string') return { ok: false as const, error: 'Invalid steer' }
    return workers.steer({ ...target, text })
  })
  ipc.handle(WORKERS_CHANNELS.stop, (_event, raw: unknown) => {
    const target = parseWorkerTarget(raw)
    return target ? workers.stop(target) : { ok: false as const, error: 'Invalid stop' }
  })
  ipc.handle(WORKERS_CHANNELS.rerun, (_event, raw: unknown) => {
    const target = parseWorkerTarget(raw)
    return target ? workers.rerun(target) : { ok: false as const, error: 'Invalid rerun' }
  })
}
