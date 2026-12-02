import { FeatureMissingError, type HandoffRoute } from '@chaeyn/maru-protocol'
import { describe, expect, it, vi } from 'vitest'
import { HANDOFF_CHANNELS, type HandoffApi } from '../../shared/handoff'
import { createHandoffService, type HandoffSource } from './handoff'
import { registerHandoffIpc } from './handoff-ipc'

const route: HandoffRoute = {
  message: 'msg-user',
  mode: 'ask',
  parts: [
    { bot: 'study', name: 'Study', topic: 'homework', reason: 'School work', state: 'handed' },
  ],
}

function source(answer: (method: string, params: unknown) => unknown, connected = true) {
  const call = vi.fn(async (method: string, params: unknown) => answer(method, params))
  return { call, source: { isConnected: () => connected, call } as unknown as HandoffSource }
}

describe('hand-off service', () => {
  it('answers the card for the message with a fresh key and returns the new route', async () => {
    const { call, source: server } = source(() => ({ route }))
    const result = await createHandoffService(server, () => 'k-1').answer('msg-user', 'hand')
    expect(result).toEqual({ ok: true, value: route })
    expect(call).toHaveBeenCalledWith('handoff.answer', {
      message: 'msg-user',
      choice: 'hand',
      key: 'k-1',
    })
  })

  it('undoes the part handed to one bot', async () => {
    const { call, source: server } = source(() => ({ route }))
    await createHandoffService(server, () => 'k-2').undo('msg-user', 'study')
    expect(call).toHaveBeenCalledWith('handoff.undo', {
      message: 'msg-user',
      bot: 'study',
      key: 'k-2',
    })
  })

  it('sets and clears the per-bot mode through bot.update', async () => {
    const { call, source: server } = source((_method, params) => {
      const { handoff } = params as { handoff: string | null }
      return { id: 'study', name: 'Study', ...(handoff === null ? {} : { handoff }) }
    })
    const service = createHandoffService(server, () => 'k-3')
    expect(await service.setMode('study', 'auto')).toEqual({ ok: true, value: 'auto' })
    expect(await service.setMode('study', null)).toEqual({ ok: true, value: null })
    expect(call).toHaveBeenLastCalledWith('bot.update', { id: 'study', key: 'k-3', handoff: null })
  })

  it('says the server is offline without calling it', async () => {
    const { call, source: server } = source(() => null, false)
    expect(await createHandoffService(server).answer('msg-user', 'keep')).toMatchObject({
      ok: false,
      code: 'offline',
    })
    expect(call).not.toHaveBeenCalled()
  })

  it('tells the person to update an older server instead of passing on its error', async () => {
    const { source: server } = source((method) => {
      throw new FeatureMissingError({ side: 'server', feature: method })
    })
    expect(await createHandoffService(server).answer('msg-user', 'hand')).toMatchObject({
      ok: false,
      code: 'outdated',
      missing: { side: 'server', feature: 'handoff.answer' },
    })
  })
})

describe('hand-off IPC', () => {
  function register() {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
    const ipc = {
      handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) =>
        handlers.set(channel, handler),
      removeHandler: (channel: string) => handlers.delete(channel),
    }
    const service = {
      answer: vi.fn(async () => ({ ok: true as const, value: route })),
      undo: vi.fn(async () => ({ ok: true as const, value: route })),
      setMode: vi.fn(async () => ({ ok: true as const, value: null })),
    } satisfies HandoffApi
    const stop = registerHandoffIpc({ ipc: ipc as never, service })
    const window = { sender: { getType: () => 'window' } }
    const invoke = (channel: string, ...args: unknown[]) => handlers.get(channel)?.(window, ...args)
    return { handlers, service, stop, invoke }
  }

  it('passes checked arguments to the service', async () => {
    const { service, invoke } = register()
    await invoke(HANDOFF_CHANNELS.answer, 'msg-user', 'keep')
    await invoke(HANDOFF_CHANNELS.undo, 'msg-user', 'study')
    await invoke(HANDOFF_CHANNELS.setMode, 'study', null)
    expect(service.answer).toHaveBeenCalledWith('msg-user', 'keep')
    expect(service.undo).toHaveBeenCalledWith('msg-user', 'study')
    expect(service.setMode).toHaveBeenCalledWith('study', null)
  })

  it('refuses bad arguments and callers that are not a window', async () => {
    const { handlers, service, stop, invoke } = register()
    expect(await invoke(HANDOFF_CHANNELS.answer, 'msg-user', 'maybe')).toMatchObject({ ok: false })
    expect(await invoke(HANDOFF_CHANNELS.setMode, 'study', 'sometimes')).toMatchObject({
      ok: false,
    })
    const fromView = handlers.get(HANDOFF_CHANNELS.undo)?.(
      { sender: { getType: () => 'webview' } },
      'msg-user',
      'study',
    )
    expect(await fromView).toMatchObject({ ok: false })
    expect(service.answer).not.toHaveBeenCalled()
    expect(service.undo).not.toHaveBeenCalled()
    expect(service.setMode).not.toHaveBeenCalled()
    stop()
    expect(handlers.size).toBe(0)
  })
})
