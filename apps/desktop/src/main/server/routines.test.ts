import {
  createDeviceIdentity,
  publicKeyRawBase64Url,
  signDevicePayload,
} from '@chaeyn/maru-openclaw-bridge'
import type { Routine as ServerRoutine } from '@chaeyn/maru-protocol'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ASSISTANT_CHANNELS, type AssistantPush, type Message } from '../../shared/assistant'
import { ipcPair } from '../assistant/fakeIpc'
import { registerRoutinesIpc } from '../assistant/routinesIpc'
import { createServerAssistant, type ServerAssistant } from './assistant'
import { connectMaruServer } from './client'
import { FakeMaruServer } from './fake-server'
import { createServerRoutines, type ServerRoutines } from './routines'

const KEY = 'agent:scout:main'

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function routine(id: string, change: Partial<ServerRoutine> = {}): ServerRoutine {
  return {
    id,
    bot: 'scout',
    name: `Routine ${id}`,
    prompt: `Run ${id}`,
    schedule: {
      kind: 'weekly',
      days: [1, 2, 3, 4, 5],
      times: [{ hour: 8, minute: 15 }],
      tz: 'Asia/Seoul',
    },
    enabled: true,
    lastRunAt: null,
    nextRunAt: '2026-01-05T08:15:00.000Z',
    ...change,
  }
}

async function setup(seed: ServerRoutine[] = []) {
  const server = await FakeMaruServer.start()
  cleanups.push(() => server.close())
  server.createBot('scout', 'Scout')
  for (const row of seed) server.setRoutine(row)
  const keys = createDeviceIdentity()
  const device = server.addDevice(publicKeyRawBase64Url(keys.publicKeyPem))
  const pushes: AssistantPush[] = []
  let ids = 0
  let changes = 0
  let chat: ServerAssistant | null = null
  let routines: ServerRoutines | null = null
  const client = connectMaruServer({
    url: server.url,
    device,
    sign: (text) => signDevicePayload(keys.privateKeyPem, text),
    headers: () => undefined,
    onStatus: (status) => {
      if (status.kind === 'connected') routines?.resume()
    },
    onRoster: () => undefined,
    onEvent: (frame) => {
      routines?.apply(frame)
      chat?.apply(frame)
    },
    delay: () => 5,
  })
  cleanups.push(() => client.stop())
  routines = createServerRoutines({
    call: (method, params) => client.call(method, params),
    changed: () => {
      changes += 1
    },
    newId: () => `id-${String(++ids)}`,
    timeZone: () => 'Asia/Seoul',
  })
  const serverRoutines = routines
  chat = createServerAssistant({
    call: (method, params, answered) => client.call(method, params, answered),
    roster: () => client.roster(),
    emit: (push) => pushes.push(push),
    newId: () => `chat-${String(++ids)}`,
    routineName: (id) => serverRoutines.name(id),
  })
  const gateway = {
    setRoutineEnabled: vi.fn(async () => ({ ok: true as const })),
    updateRoutineSchedule: vi.fn(async () => ({ ok: true as const })),
    runRoutine: vi.fn(async () => ({ ok: true as const })),
    openRoutineSession: vi.fn(async () => ({ ok: true as const, sessionKey: 'agent:jarvis:main' })),
  }
  const ipc = ipcPair()
  const serverBot = (agentId: string) => client.roster().bots.some((bot) => bot.id === agentId)
  registerRoutinesIpc(ipc.ipcMain, gateway, {
    owns: (id) => {
      const bot = serverRoutines.botOf(id)
      return bot !== null && serverBot(bot)
    },
    ownsBot: serverBot,
    routines: serverRoutines,
  })
  const invoke = (channel: string, ...args: unknown[]) => ipc.ipcRenderer.invoke(channel, ...args)
  await vi.waitFor(() => expect(client.roster().bots).toHaveLength(1))
  await vi.waitFor(() => expect(serverRoutines.routines()).toHaveLength(seed.length))
  const calls = (method: string) => server.requests.filter((request) => request.method === method)
  const messages = () => pushes.flatMap((push) => (push.type === 'message' ? [push.message] : []))
  const lastMessage = (id: string): Message | undefined =>
    messages().findLast((message) => message.id === id)
  return {
    server,
    chat,
    routines: serverRoutines,
    gateway,
    invoke,
    calls,
    pushes,
    messages,
    lastMessage,
    changes: () => changes,
  }
}

describe('Maru Server routines', () => {
  it('lists each schedule kind in the desktop routine shape', async () => {
    const h = await setup([
      routine('weekly'),
      routine('every', { schedule: { kind: 'every', minutes: 30 }, nextRunAt: null }),
      routine('once', { schedule: { kind: 'once', at: '2026-03-01T09:00:00.000Z' } }),
    ])
    const byId = Object.fromEntries(h.routines.routines().map((row) => [row.id, row]))
    expect(byId.weekly).toMatchObject({
      agentId: 'scout',
      backend: 'maru-server',
      schedule: 'Weekdays at 8:15 AM (Asia/Seoul)',
      scheduleKind: 'cron',
      tz: 'Asia/Seoul',
      weekly: { days: [1, 2, 3, 4, 5], times: [{ hour: 8, minute: 15 }] },
      nextRunAt: Date.parse('2026-01-05T08:15:00.000Z'),
      sessionKey: KEY,
      prompt: 'Run weekly',
    })
    expect(byId.every).toMatchObject({
      scheduleKind: 'every',
      everyMs: 30 * 60_000,
      schedule: 'Every 30 minutes',
      nextRunAt: null,
    })
    expect(byId.once).toMatchObject({
      scheduleKind: 'at',
      atMs: Date.parse('2026-03-01T09:00:00.000Z'),
    })
  })

  it('creates, edits, runs now, and deletes a routine through the routine methods', async () => {
    const h = await setup()

    const created = await h.invoke(ASSISTANT_CHANNELS.createRoutine, {
      agentId: 'scout',
      name: 'Morning brief',
      prompt: 'Summarize my day',
      schedule: { days: [1, 3, 5], times: [{ hour: 7, minute: 30 }] },
    })
    expect(created).toEqual({ ok: true })
    expect(h.calls('routine.create').map((request) => request.params)).toEqual([
      {
        id: 'id-1',
        bot: 'scout',
        name: 'Morning brief',
        prompt: 'Summarize my day',
        schedule: {
          kind: 'weekly',
          days: [1, 3, 5],
          times: [{ hour: 7, minute: 30 }],
          tz: 'Asia/Seoul',
        },
      },
    ])
    expect(h.routines.routines().map((row) => row.name)).toEqual(['Morning brief'])

    await expect(h.invoke(ASSISTANT_CHANNELS.setRoutineEnabled, 'id-1', false)).resolves.toEqual({
      ok: true,
    })
    await expect(
      h.invoke(ASSISTANT_CHANNELS.updateRoutineSchedule, 'id-1', {
        days: [0, 6],
        times: [
          { hour: 9, minute: 0 },
          { hour: 21, minute: 45 },
        ],
      }),
    ).resolves.toEqual({ ok: true })
    await expect(
      h.invoke(ASSISTANT_CHANNELS.editRoutine, {
        id: 'id-1',
        name: 'Weekend brief',
        prompt: 'Summarize my weekend',
        schedule: { days: [0, 6], times: [{ hour: 10, minute: 0 }] },
      }),
    ).resolves.toEqual({ ok: true })
    expect(h.calls('routine.update').map((request) => request.params)).toEqual([
      { id: 'id-1', key: 'id-2', enabled: false },
      {
        id: 'id-1',
        key: 'id-3',
        schedule: {
          kind: 'weekly',
          days: [0, 6],
          times: [
            { hour: 9, minute: 0 },
            { hour: 21, minute: 45 },
          ],
          tz: 'Asia/Seoul',
        },
      },
      {
        id: 'id-1',
        key: 'id-4',
        name: 'Weekend brief',
        prompt: 'Summarize my weekend',
        schedule: {
          kind: 'weekly',
          days: [0, 6],
          times: [{ hour: 10, minute: 0 }],
          tz: 'Asia/Seoul',
        },
      },
    ])
    expect(h.server.routines()[0]).toMatchObject({ name: 'Weekend brief', enabled: false })
    expect(h.routines.routines()[0]).toMatchObject({ name: 'Weekend brief', enabled: false })

    await expect(h.invoke(ASSISTANT_CHANNELS.runRoutine, 'id-1')).resolves.toEqual({ ok: true })
    expect(h.calls('routine.run').map((request) => request.params)).toEqual([
      { id: 'id-1', key: 'id-5' },
    ])
    await vi.waitFor(() => expect(h.routines.routines()[0]?.lastStatus).toBe('ok'))
    await expect(h.invoke(ASSISTANT_CHANNELS.openRoutineSession, 'id-1')).resolves.toEqual({
      ok: true,
      sessionKey: KEY,
    })

    await expect(h.invoke(ASSISTANT_CHANNELS.deleteRoutine, 'id-1')).resolves.toEqual({ ok: true })
    expect(h.calls('routine.delete').map((request) => request.params)).toEqual([
      { id: 'id-1', key: 'id-6' },
    ])
    expect(h.server.routines()).toEqual([])
    expect(h.routines.routines()).toEqual([])
    expect(h.gateway.setRoutineEnabled).not.toHaveBeenCalled()
    expect(h.gateway.updateRoutineSchedule).not.toHaveBeenCalled()
    expect(h.gateway.runRoutine).not.toHaveBeenCalled()
    expect(h.gateway.openRoutineSession).not.toHaveBeenCalled()
  })

  it('sends interval and one-time schedules in the server shape', async () => {
    const h = await setup([
      routine('every', { schedule: { kind: 'every', minutes: 30 } }),
      routine('once', { schedule: { kind: 'once', at: '2026-03-01T09:00:00.000Z' } }),
    ])
    await h.invoke(ASSISTANT_CHANNELS.updateRoutineSchedule, 'every', {
      kind: 'every',
      everyMs: 2 * 3_600_000,
    })
    const at = Date.parse('2026-04-01T06:30:00.000Z')
    await h.invoke(ASSISTANT_CHANNELS.updateRoutineSchedule, 'once', { kind: 'at', atMs: at })
    expect(
      h
        .calls('routine.update')
        .map((request) => (request.params as { schedule?: unknown }).schedule),
    ).toEqual([
      { kind: 'every', minutes: 120 },
      { kind: 'once', at: '2026-04-01T06:30:00.000Z' },
    ])
    await expect(
      h.invoke(ASSISTANT_CHANNELS.updateRoutineSchedule, 'every', {
        kind: 'every',
        everyMs: 30_000,
      }),
    ).resolves.toMatchObject({ ok: false })
    await expect(
      h.invoke(ASSISTANT_CHANNELS.updateRoutineSchedule, 'every', { kind: 'at', atMs: at }),
    ).resolves.toEqual({ ok: false, error: 'an edit keeps the schedule kind' })
  })

  it("keeps a Gateway bot's routine calls on the Gateway service", async () => {
    const h = await setup([routine('weekly')])
    const before = h.server.requests.length

    await h.invoke(ASSISTANT_CHANNELS.setRoutineEnabled, 'gateway-job', false)
    await h.invoke(ASSISTANT_CHANNELS.updateRoutineSchedule, 'gateway-job', {
      days: [1],
      times: [{ hour: 8, minute: 0 }],
    })
    await h.invoke(ASSISTANT_CHANNELS.runRoutine, 'gateway-job')
    await h.invoke(ASSISTANT_CHANNELS.openRoutineSession, 'gateway-job')

    expect(h.gateway.setRoutineEnabled).toHaveBeenCalledWith('gateway-job', false)
    expect(h.gateway.updateRoutineSchedule).toHaveBeenCalledWith('gateway-job', {
      days: [1],
      times: [{ hour: 8, minute: 0 }],
    })
    expect(h.gateway.runRoutine).toHaveBeenCalledWith('gateway-job')
    expect(h.gateway.openRoutineSession).toHaveBeenCalledWith('gateway-job')

    await expect(
      h.invoke(ASSISTANT_CHANNELS.createRoutine, {
        agentId: 'jarvis',
        name: 'Brief',
        prompt: 'Brief me',
        schedule: { days: [1], times: [{ hour: 8, minute: 0 }] },
      }),
    ).resolves.toMatchObject({ ok: false })
    await expect(h.invoke(ASSISTANT_CHANNELS.deleteRoutine, 'gateway-job')).resolves.toMatchObject({
      ok: false,
    })
    expect(h.server.requests.slice(before)).toEqual([])
  })
})

describe('Maru Server routine cards', () => {
  it('shows a card with the steps of its run instead of a separate work trace', async () => {
    const h = await setup([routine('brief', { name: 'Morning brief' })])
    await h.chat.openSession(KEY)

    const { turn, card } = h.server.runRoutine('brief', {
      steps: [
        { id: 'step-mail', tool: 'mail.search', summary: 'Read 4 new mails' },
        { id: 'step-cal', tool: 'calendar.list', summary: 'Read today' },
      ],
      text: 'Two meetings today.',
    })

    await vi.waitFor(() => expect(h.lastMessage(card.id)?.card).toBeDefined())
    expect(h.lastMessage(card.id)).toMatchObject({
      role: 'assistant',
      text: 'Two meetings today.',
      card: { routine: 'brief', name: 'Morning brief', error: false },
    })
    expect(h.lastMessage(card.id)?.card?.steps.map((step) => step.title)).toEqual([
      'Read 4 new mails',
      'Read today',
    ])
    expect(h.messages().some((message) => message.id.startsWith('step-'))).toBe(false)
    await vi.waitFor(() => {
      const run = h.pushes
        .flatMap((push) => (push.type === 'run' ? [push.run] : []))
        .findLast((candidate) => candidate.runId === turn.id)
      expect(run).toMatchObject({ state: 'done', steps: [] })
    })

    const history = await h.chat.openSession(KEY)
    const shown = history.messages.find((message) => message.id === card.id)
    expect(shown?.card?.steps.map((step) => step.id)).toEqual(['step-mail', 'step-cal'])
    expect(history.messages.some((message) => message.id.startsWith('step-'))).toBe(false)
  })

  it('marks the error card from the failed notice and from the turn on reload', async () => {
    const h = await setup([routine('alerts', { name: 'Alerts' })])
    await h.chat.openSession(KEY)

    const { card } = h.server.runRoutine('alerts', {
      steps: [{ id: 'step-x', tool: 'mail.search', summary: 'Mail search', status: 'failed' }],
      error: 'Every model in the chain failed.',
    })

    await vi.waitFor(() => expect(h.lastMessage(card.id)?.card?.error).toBe(true))
    expect(h.lastMessage(card.id)).toMatchObject({
      text: 'Every model in the chain failed.',
      card: { name: 'Alerts', error: true },
    })
    expect(h.lastMessage(card.id)?.card?.steps.map((step) => step.status)).toEqual(['error'])

    const fresh = await setup([routine('alerts', { name: 'Alerts' })])
    fresh.server.runRoutine('alerts', { error: 'Every model in the chain failed.' })
    const history = await fresh.chat.openSession(KEY)
    expect(history.messages.find((message) => message.card)?.card).toMatchObject({
      name: 'Alerts',
      error: true,
    })
  })

  it('names a card whose routine was deleted as a routine', async () => {
    const h = await setup([routine('gone', { name: 'Gone soon' })])
    h.server.runRoutine('gone', { text: 'Done.' })
    await h.invoke(ASSISTANT_CHANNELS.deleteRoutine, 'gone')
    const history = await h.chat.openSession(KEY)
    expect(history.messages.find((message) => message.card)?.card?.name).toBe('Routine')
  })
})
