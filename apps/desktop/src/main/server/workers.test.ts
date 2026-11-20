import { testDevice } from './test-device'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WorkersSnapshot } from '../../shared/jobs'
import { createWorkersApi } from '../../preload/workersApi'
import { ipcPair } from '../assistant/fakeIpc'
import { registerWorkersIpc } from '../assistant/workersIpc'
import { connectMaruServer } from './client'
import { FakeMaruServer, testWorker } from './fake-server'
import { createServerWorkers } from './workers'

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function setup() {
  const server = await FakeMaruServer.start()
  cleanups.push(() => server.close())
  server.createBot('chief', 'Chief')
  server.createBot('writer', 'Writer')
  server.setWorker(testWorker('fix', 'chief', { title: 'Fix login test' }))
  server.setWorker(
    testWorker('outline', 'writer', { title: 'Draft outline', status: 'done', seen: false }),
  )
  const keys = testDevice()
  const device = server.addDevice(keys.publicKey)
  let ids = 0
  let connected = false
  const workers = createServerWorkers({
    call: (method, params) => client.call(method, params),
    connected: () => connected,
    newId: () => `key-${String(++ids)}`,
  })
  const client = connectMaruServer({
    url: server.url,
    device,
    sign: keys.sign,
    headers: () => undefined,
    onStatus: (status) => {
      const was = connected
      connected = status.kind === 'connected'
      if (connected && !was) workers.resume()
    },
    onRoster: () => undefined,
    onEvent: (frame) => workers.apply(frame),
    delay: () => 5,
  })
  cleanups.push(() => client.stop())
  const ipc = ipcPair()
  registerWorkersIpc(ipc.ipcMain, workers)
  const api = createWorkersApi(ipc.ipcRenderer)
  await vi.waitFor(() => expect(client.roster().bots).toHaveLength(2))
  const lists = () => server.requests.filter((request) => request.method === 'worker.list')
  const watch = (agentId: string) => {
    const seen: WorkersSnapshot[] = []
    const stop = api.watch({ agentId }, (snapshot) => seen.push(snapshot))
    cleanups.push(stop)
    const last = () => seen.at(-1)?.workers ?? []
    return { seen, last, stop }
  }
  return { server, client, api, lists, watch }
}

describe('Workers from Maru Server', () => {
  it("lists the bot's Workers from worker.list when watched", async () => {
    const h = await setup()
    const chief = h.watch('chief')
    await vi.waitFor(() => expect(chief.last().map((row) => row.id)).toEqual(['fix']))
    expect(chief.last()[0]).toMatchObject({
      title: 'Fix login test',
      status: 'running',
      agentId: 'chief',
      engine: 'claude',
      instruction: 'Work on fix',
      capabilities: ['steer', 'stop', 'rerun'],
      seen: true,
      stopRequested: false,
    })
    expect(h.lists().map((request) => request.params)).toEqual([{ bot: 'chief' }])
  })

  it('lists a bot once for watches that start together', async () => {
    const h = await setup()
    const first = h.watch('chief')
    const second = h.watch('chief')
    const third = h.watch('chief')
    for (const watch of [first, second, third]) {
      await vi.waitFor(() => expect(watch.last().map((row) => row.id)).toEqual(['fix']))
    }
    expect(h.lists()).toHaveLength(1)
  })

  it('shows a Worker only under its owner bot', async () => {
    const h = await setup()
    const chief = h.watch('chief')
    const writer = h.watch('writer')
    await vi.waitFor(() => expect(writer.last().map((row) => row.id)).toEqual(['outline']))
    await vi.waitFor(() => expect(chief.last().map((row) => row.id)).toEqual(['fix']))
    h.server.setWorker(testWorker('review', 'writer', { title: 'Review draft' }))
    await vi.waitFor(() =>
      expect(writer.last().map((row) => row.id)).toEqual(['outline', 'review']),
    )
    expect(chief.last().map((row) => row.id)).toEqual(['fix'])
  })

  it('adds, updates and finishes a Worker from worker events, with no polling', async () => {
    const h = await setup()
    const chief = h.watch('chief')
    await vi.waitFor(() => expect(chief.last()).toHaveLength(1))
    h.server.setWorker(testWorker('docs', 'chief', { title: 'Write docs' }))
    await vi.waitFor(() => expect(chief.last().map((row) => row.id)).toEqual(['fix', 'docs']))
    h.server.updateWorker('docs', { activity: 'Editing README.md' })
    await vi.waitFor(() =>
      expect(chief.last().find((row) => row.id === 'docs')?.progress).toBe('Editing README.md'),
    )
    h.server.updateWorker('docs', { status: 'done', progress: 'Docs written' })
    await vi.waitFor(() =>
      expect(chief.last().find((row) => row.id === 'docs')).toMatchObject({
        status: 'done',
        progress: 'Docs written',
        seen: false,
      }),
    )
    h.server.updateWorker('fix', { status: 'needs-input' })
    await vi.waitFor(() =>
      expect(chief.last().find((row) => row.id === 'fix')?.status).toBe('waiting'),
    )
    await new Promise((resolve) => setTimeout(resolve, 3500))
    expect(h.lists()).toHaveLength(1)
  })

  it('counts finished Workers from the seen flag and dismisses them on the server', async () => {
    const h = await setup()
    const writer = h.watch('writer')
    await vi.waitFor(() => expect(writer.last()[0]?.seen).toBe(false))
    await expect(h.api.dismiss({ agentId: 'writer', workerId: 'outline' })).resolves.toEqual({
      ok: true,
    })
    await vi.waitFor(() => expect(writer.last()[0]?.seen).toBe(true))
    expect(
      h.server.requests.find((request) => request.method === 'worker.dismiss')?.params,
    ).toEqual({ id: 'outline', key: 'key-1' })
  })

  it('steers, stops and re-runs a Worker through the server', async () => {
    const h = await setup()
    const chief = h.watch('chief')
    await vi.waitFor(() => expect(chief.last()).toHaveLength(1))
    await expect(
      h.api.steer({ agentId: 'chief', workerId: 'fix', text: 'Also run lint' }),
    ).resolves.toEqual({ ok: true })
    expect(h.server.steers).toEqual([{ id: 'fix', text: 'Also run lint' }])

    await expect(h.api.stop({ agentId: 'chief', workerId: 'fix' })).resolves.toEqual({ ok: true })
    await vi.waitFor(() => expect(chief.last()[0]?.stopRequested).toBe(true))
    h.server.updateWorker('fix', { status: 'cancelled' })
    await vi.waitFor(() => expect(chief.last()[0]?.status).toBe('cancelled'))

    await expect(h.api.rerun({ agentId: 'chief', workerId: 'fix' })).resolves.toEqual({ ok: true })
    await vi.waitFor(() =>
      expect(chief.last()[0]).toMatchObject({ status: 'running', stopRequested: false }),
    )
    expect(
      h.server.requests
        .filter(
          (request) => request.method.startsWith('worker.') && request.method !== 'worker.list',
        )
        .map((request) => request.method),
    ).toEqual(['worker.steer', 'worker.stop', 'worker.rerun'])
  })

  it("returns the server error and refuses another bot's Worker", async () => {
    const h = await setup()
    h.server.setWorker(testWorker('note', 'chief', { kind: 'other', capabilities: ['stop'] }))
    const chief = h.watch('chief')
    await vi.waitFor(() => expect(chief.last()).toHaveLength(2))
    await expect(h.api.rerun({ agentId: 'chief', workerId: 'note' })).resolves.toEqual({
      ok: false,
      error: 'this worker cannot rerun',
    })
    await expect(h.api.stop({ agentId: 'writer', workerId: 'fix' })).resolves.toEqual({
      ok: false,
      error: 'This Worker is not listed for this bot.',
    })
    expect(h.server.requests.some((request) => request.method === 'worker.stop')).toBe(false)
  })

  it('lists the watched bots again after a reconnect', async () => {
    const h = await setup()
    const chief = h.watch('chief')
    await vi.waitFor(() => expect(chief.last()).toHaveLength(1))
    h.server.cut()
    h.server.trim()
    await vi.waitFor(() => expect(h.lists().length).toBeGreaterThanOrEqual(2))
    expect(h.lists().every((request) => JSON.stringify(request.params) === '{"bot":"chief"}')).toBe(
      true,
    )
  })
})
