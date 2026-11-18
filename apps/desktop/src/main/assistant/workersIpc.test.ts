import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkersSnapshot } from '../../shared/jobs'
import { createWorkersApi } from '../../preload/workersApi'
import { ipcPair } from './fakeIpc'
import { registerWorkersIpc } from './workersIpc'

const snapshotFor = (agentId: string): WorkersSnapshot => ({
  agentId,
  sessionKey: null,
  workers: [],
  gaps: [],
  fetchedAt: 0,
})

const flush = () => vi.advanceTimersByTimeAsync(0)

function setup(loadWorkers: (input: { agentId: string }) => Promise<WorkersSnapshot>) {
  const ipc = ipcPair()
  const failed = { ok: false as const, error: 'unused' }
  registerWorkersIpc(ipc.ipcMain, {
    loadWorkers,
    steerWorker: async () => failed,
    stopWorker: async () => failed,
    releaseWorker: async () => failed,
    rerunWorker: async () => failed,
    takeControlWorker: async () => failed,
  })
  return createWorkersApi(ipc.ipcRenderer)
}

describe('Workers watch IPC', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('gives each watch in a window only its own bot and stops only the watch that ended', async () => {
    let loads = 0
    // Every load differs, as it does while a Worker is running.
    const api = setup(async (input) => ({
      ...snapshotFor(input.agentId),
      gaps: (loads += 1) % 2 ? [] : ['cron-runs'],
    }))
    const seen: Record<string, string[]> = { chief: [], writer: [] }
    const stopChief = api.watch({ agentId: 'chief' }, (snap) => seen.chief?.push(snap.agentId))
    api.watch({ agentId: 'writer' }, (snap) => seen.writer?.push(snap.agentId))
    await flush()
    expect(seen).toEqual({ chief: ['chief'], writer: ['writer'] })

    stopChief()
    await vi.advanceTimersByTimeAsync(3000)
    expect(seen).toEqual({ chief: ['chief'], writer: ['writer', 'writer'] })
  })

  it('sends a snapshot again only when its content changed', async () => {
    let workers: WorkersSnapshot['workers'] = []
    let fetchedAt = 0
    const api = setup(async (input) => ({
      ...snapshotFor(input.agentId),
      workers,
      fetchedAt: (fetchedAt += 1),
    }))
    const seen: number[] = []
    api.watch({ agentId: 'chief' }, (snap) => seen.push(snap.workers.length))
    await flush()
    await vi.advanceTimersByTimeAsync(9000)
    expect(seen).toEqual([0])

    workers = [{ id: 'job-1' } as WorkersSnapshot['workers'][number]]
    await vi.advanceTimersByTimeAsync(3000)
    expect(seen).toEqual([0, 1])
    await vi.advanceTimersByTimeAsync(6000)
    expect(seen).toEqual([0, 1])
  })

  it('drops a snapshot that was still loading when its watch stopped', async () => {
    let release: (snapshot: WorkersSnapshot) => void = () => undefined
    const api = setup(
      (input) =>
        new Promise((resolve) => {
          release = () => resolve(snapshotFor(input.agentId))
        }),
    )
    const seen: string[] = []
    const stop = api.watch({ agentId: 'chief' }, (snap) => seen.push(snap.agentId))
    stop()
    release(snapshotFor('chief'))
    await flush()
    expect(seen).toEqual([])
  })
})
