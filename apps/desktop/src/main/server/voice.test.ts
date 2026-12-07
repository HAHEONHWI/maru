import { afterEach, describe, expect, it, vi } from 'vitest'
import { VOICE_PUSH_MAX_BYTES, VOICE_TTS_TEXT_MAX } from '@chaeyn/maru-protocol'
import { VOICE_CHANNELS, type VoiceApi } from '../../shared/voice'
import { connectMaruServer, type MaruServerClient } from './client'
import { FakeMaruServer } from './fake-server'
import { testDevice } from './test-device'
import { createVoiceService } from './voice'
import { registerVoiceIpc } from './voice-ipc'

const servers: FakeMaruServer[] = []
const clients: MaruServerClient[] = []

afterEach(async () => {
  for (const client of clients.splice(0)) client.stop()
  for (const server of servers.splice(0)) await server.close()
})

const until = (check: () => boolean) => vi.waitFor(() => expect(check()).toBe(true))

async function connected(prepare: (server: FakeMaruServer) => void = () => undefined) {
  const server = await FakeMaruServer.start()
  servers.push(server)
  prepare(server)
  const keys = testDevice()
  const eventListeners = new Set<(frame: import('@chaeyn/maru-protocol').EventFrame) => void>()
  const client = connectMaruServer({
    url: server.url,
    device: server.addDevice(keys.publicKey),
    sign: (text) => keys.sign(text),
    headers: () => undefined,
    onStatus: () => undefined,
    onRoster: () => undefined,
    onEvent: (frame) => {
      for (const listener of eventListeners) listener(frame)
    },
    delay: () => 5,
  })
  clients.push(client)
  await until(() => client.status().kind === 'connected')
  const service = createVoiceService(
    {
      isConnected: () => client.status().kind === 'connected',
      call: (method, params) => client.call(method, params),
      onEvent: (listener) => {
        eventListeners.add(listener)
        return () => eventListeners.delete(listener)
      },
    },
    async () => true,
  )
  return { server, service }
}

function sessionOf(result: Awaited<ReturnType<VoiceApi['open']>>): string {
  if (!result.ok) throw new Error(result.error)
  return result.value.session
}

describe('voice service', () => {
  it('streams each chunk to the server as it arrives and returns the transcript', async () => {
    const { server, service } = await connected((server) => {
      server.voiceTranscript = 'Book a table for two'
    })
    const session = sessionOf(await service.open())
    expect(await service.push(session, Uint8Array.of(1, 0, 255, 127))).toEqual({
      ok: true,
      value: null,
    })
    expect(await service.push(session, new Uint8Array([9, 8, 7, 6]).subarray(2))).toEqual({
      ok: true,
      value: null,
    })
    expect(await service.close(session)).toEqual({
      ok: true,
      value: { text: 'Book a table for two', engine: 'whisper-cpp' },
    })
    expect(server.voiceHeard).toEqual([{ session, audio: Buffer.from([1, 0, 255, 127, 7, 6]) }])
  })

  it('reports why no engine is ready', async () => {
    const { service } = await connected((server) => {
      server.voiceEngines = [
        {
          engine: 'whisper-cpp',
          backend: 'local',
          remote: false,
          ready: false,
          reason: 'no_model',
        },
      ]
    })
    expect(await service.status()).toEqual({
      ok: true,
      value: {
        stt: [
          {
            engine: 'whisper-cpp',
            backend: 'local',
            remote: false,
            ready: false,
            reason: 'no_model',
          },
        ],
        tts: [{ engine: 'supertonic', backend: 'local', remote: false, ready: true, reason: null }],
        gpuServer: null,
        api: { configured: false, enabled: false },
      },
    })
    expect(await service.open()).toMatchObject({ ok: false, code: 'failed' })
  })

  it('drops a cancelled session so a later push is refused', async () => {
    const { server, service } = await connected()
    const session = sessionOf(await service.open())
    expect(await service.cancel(session)).toEqual({ ok: true, value: null })
    expect(await service.push(session, Uint8Array.of(1, 2))).toMatchObject({
      ok: false,
      code: 'failed',
    })
    expect(server.voiceHeard).toEqual([])
  })

  it('refuses every voice method on a server that does not list it, without sending it', async () => {
    const { server, service } = await connected((server) => {
      server.features = ['hello', 'app.version', 'bot.list']
    })
    const calls = [
      ['voice.status', () => service.status()],
      ['voice.stt.open', () => service.open()],
      ['voice.stt.push', () => service.push('stt-1', Uint8Array.of(1, 2))],
      ['voice.stt.close', () => service.close('stt-1')],
      ['voice.stt.cancel', () => service.cancel('stt-1')],
      ['voice.tts.open', () => service.ttsOpen('Hello')],
      ['voice.tts.read', () => service.ttsRead('tts-1')],
      ['voice.tts.cancel', () => service.ttsCancel('tts-1')],
      ['voice.gpu.set', () => service.setGpu('http://gpu-box:8000')],
      ['voice.api.set', () => service.setApi({ enabled: false })],
    ] as const
    for (const [method, call] of calls) {
      expect(await call()).toEqual({
        ok: false,
        code: 'outdated',
        error: 'This needs a newer Maru Server. Update Maru Server.',
        missing: { side: 'server', feature: method },
      })
    }
    expect(server.requests.some((request) => request.method.startsWith('voice.'))).toBe(false)
  })

  it('reads speech piece by piece as bytes with each rate until the last one', async () => {
    const { server, service } = await connected((server) => {
      server.ttsPieces = [
        { audio: Buffer.from([1, 0, 255, 127]), rate: 44_100 },
        { audio: Buffer.from([0, 128]), rate: 24_000 },
      ]
    })
    const opened = await service.ttsOpen('**Hello** there.')
    if (!opened.ok) throw new Error(opened.error)
    const { session } = opened.value
    expect(await service.ttsRead(session)).toEqual({
      ok: true,
      value: { audio: Uint8Array.of(1, 0, 255, 127), rate: 44_100, done: false },
    })
    expect(await service.ttsRead(session)).toEqual({
      ok: true,
      value: { audio: Uint8Array.of(0, 128), rate: 24_000, done: true },
    })
    expect(server.ttsTexts).toEqual(['**Hello** there.'])
    expect(await service.ttsRead(session)).toMatchObject({ ok: false, code: 'failed' })
  })

  it('says a text has nothing to speak apart from other failures', async () => {
    const { server, service } = await connected()
    expect(await service.ttsOpen('```')).toMatchObject({ ok: false, code: 'unspeakable' })
    server.ttsEngines = [
      { engine: 'supertonic', backend: 'local', remote: false, ready: false, reason: 'no_model' },
    ]
    expect(await service.ttsOpen('Hello')).toMatchObject({ ok: false, code: 'failed' })
  })

  it('drops a cancelled speech session so a later read is refused', async () => {
    const { service } = await connected()
    const opened = await service.ttsOpen('Hello')
    if (!opened.ok) throw new Error(opened.error)
    expect(await service.ttsCancel(opened.value.session)).toEqual({ ok: true, value: null })
    expect(await service.ttsRead(opened.value.session)).toMatchObject({
      ok: false,
      code: 'failed',
    })
  })

  it('saves and clears the GPU server address and answers with the new status', async () => {
    const { server, service } = await connected()
    const saved = await service.setGpu('http://gpu-box:8000')
    expect(saved).toMatchObject({ ok: true, value: { gpuServer: 'http://gpu-box:8000' } })
    expect(server.gpuServer).toBe('http://gpu-box:8000')
    expect(await service.setGpu(null)).toMatchObject({ ok: true, value: { gpuServer: null } })
    expect(await service.status()).toMatchObject({ ok: true, value: { gpuServer: null } })
  })

  it('saves, enables, and removes the Soniox API settings through voice.api.set', async () => {
    const { server, service } = await connected()
    expect(await service.setApi({ apiKey: 'test-soniox-key-0042' })).toMatchObject({
      ok: true,
      value: { api: { configured: true, enabled: false, last4: '0042' } },
    })
    expect(server.voiceApiKey).toBe('test-soniox-key-0042')
    expect(await service.setApi({ enabled: true })).toMatchObject({
      ok: true,
      value: { api: { configured: true, enabled: true, last4: '0042' } },
    })
    expect(await service.setApi({ apiKey: null })).toMatchObject({
      ok: true,
      value: { api: { configured: false, enabled: false } },
    })
    expect(server.voiceApiKey).toBeNull()
  })

  it('maps unknown_method from a server that lists nothing to the update notice', async () => {
    const { service } = await connected((server) => {
      server.withoutMethods.add('voice.status')
    })
    expect(await service.status()).toMatchObject({
      ok: false,
      code: 'outdated',
      missing: { side: 'server', feature: 'voice.status' },
    })
  })

  it('says it is offline without calling the server', async () => {
    const call = vi.fn()
    const service = createVoiceService({ isConnected: () => false, call }, async () => true)
    expect(await service.open()).toMatchObject({ ok: false, code: 'offline' })
    expect(call).not.toHaveBeenCalled()
  })
})

describe('voice IPC', () => {
  function registered() {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
    const service = {
      status: vi.fn(),
      open: vi.fn(),
      push: vi.fn(async () => ({ ok: true as const, value: null })),
      close: vi.fn(),
      cancel: vi.fn(),
      microphone: vi.fn(async () => true),
      ttsOpen: vi.fn(async () => ({ ok: true as const, value: { session: 'tts-1' } })),
      ttsRead: vi.fn(),
      ttsCancel: vi.fn(),
      setGpu: vi.fn(async () => ({
        ok: true as const,
        value: { stt: [], tts: [], gpuServer: null },
      })),
      setApi: vi.fn(async () => ({
        ok: true as const,
        value: { stt: [], tts: [], gpuServer: null, api: { configured: false, enabled: false } },
      })),
      onPartial: vi.fn(() => () => undefined),
    } satisfies VoiceApi
    registerVoiceIpc({
      ipc: {
        handle: (channel, handler) => {
          handlers.set(channel, handler as (event: unknown, ...args: unknown[]) => unknown)
        },
        removeHandler: (channel) => {
          handlers.delete(channel)
        },
      },
      service,
    })
    const window = { sender: { getType: () => 'window' } }
    const invoke = (channel: string, ...args: unknown[]) => handlers.get(channel)?.(window, ...args)
    return { service, invoke, handlers }
  }

  it('passes audio up to 131,072 bytes and refuses a larger or empty chunk without sending it', async () => {
    const { service, invoke } = registered()
    const largest = new Uint8Array(VOICE_PUSH_MAX_BYTES)
    expect(await invoke(VOICE_CHANNELS.push, 'stt-1', largest)).toEqual({ ok: true, value: null })
    expect(service.push).toHaveBeenCalledExactlyOnceWith('stt-1', largest)
    for (const audio of [new Uint8Array(VOICE_PUSH_MAX_BYTES + 1), new Uint8Array(0), 'AAAA']) {
      expect(await invoke(VOICE_CHANNELS.push, 'stt-1', audio)).toEqual({
        ok: false,
        code: 'failed',
        error: 'Invalid audio.',
      })
    }
    expect(service.push).toHaveBeenCalledTimes(1)
  })

  it('passes text up to 20,000 characters and refuses empty or longer text without sending it', async () => {
    const { service, invoke } = registered()
    const longest = 'a'.repeat(VOICE_TTS_TEXT_MAX)
    expect(await invoke(VOICE_CHANNELS.ttsOpen, longest)).toEqual({
      ok: true,
      value: { session: 'tts-1' },
    })
    expect(service.ttsOpen).toHaveBeenCalledExactlyOnceWith(longest)
    for (const text of ['', `${longest}a`, 42]) {
      expect(await invoke(VOICE_CHANNELS.ttsOpen, text)).toEqual({
        ok: false,
        code: 'failed',
        error: 'Invalid text.',
      })
    }
    expect(service.ttsOpen).toHaveBeenCalledTimes(1)
  })

  it('passes an http or https GPU server address or null and refuses anything else', async () => {
    const { service, invoke } = registered()
    for (const url of ['http://gpu-box:8000', 'https://gpu.example.com', null]) {
      expect(await invoke(VOICE_CHANNELS.setGpu, url)).toMatchObject({ ok: true })
    }
    expect(service.setGpu.mock.calls).toEqual([
      ['http://gpu-box:8000'],
      ['https://gpu.example.com'],
      [null],
    ])
    for (const url of ['gpu-box:8000', 'ftp://gpu-box', '', undefined]) {
      expect(await invoke(VOICE_CHANNELS.setGpu, url)).toEqual({
        ok: false,
        code: 'failed',
        error: 'Invalid GPU server address.',
      })
    }
    expect(service.setGpu).toHaveBeenCalledTimes(3)
  })

  it('refuses calls that do not come from an app window', async () => {
    const { service, handlers } = registered()
    const frame = { sender: { getType: () => 'webview' } }
    expect(await handlers.get(VOICE_CHANNELS.microphone)?.(frame)).toBe(false)
    expect(await handlers.get(VOICE_CHANNELS.open)?.(frame)).toMatchObject({ ok: false })
    expect(await handlers.get(VOICE_CHANNELS.ttsOpen)?.(frame, 'Hello')).toMatchObject({
      ok: false,
    })
    expect(await handlers.get(VOICE_CHANNELS.ttsRead)?.(frame, 'tts-1')).toMatchObject({
      ok: false,
    })
    expect(await handlers.get(VOICE_CHANNELS.setGpu)?.(frame, null)).toMatchObject({ ok: false })
    expect(await handlers.get(VOICE_CHANNELS.setApi)?.(frame, { enabled: false })).toMatchObject({
      ok: false,
    })
    expect(service.microphone).not.toHaveBeenCalled()
    expect(service.open).not.toHaveBeenCalled()
    expect(service.ttsOpen).not.toHaveBeenCalled()
    expect(service.ttsRead).not.toHaveBeenCalled()
    expect(service.setGpu).not.toHaveBeenCalled()
    expect(service.setApi).not.toHaveBeenCalled()
  })

  it('validates API settings payloads before calling setApi', async () => {
    const { service, invoke } = registered()
    expect(await invoke(VOICE_CHANNELS.setApi, { apiKey: 'test-key-0001' })).toMatchObject({
      ok: true,
    })
    expect(await invoke(VOICE_CHANNELS.setApi, { enabled: true })).toMatchObject({ ok: true })
    expect(await invoke(VOICE_CHANNELS.setApi, { apiKey: null })).toMatchObject({ ok: true })
    for (const bad of [{}, { apiKey: '' }, 'raw', null]) {
      expect(await invoke(VOICE_CHANNELS.setApi, bad)).toEqual({
        ok: false,
        code: 'failed',
        error: 'Invalid API settings.',
      })
    }
    expect(service.setApi).toHaveBeenCalledTimes(3)
  })
})
