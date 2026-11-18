import type { BrowserWindow, IpcMain } from 'electron'
import { describe, expect, it } from 'vitest'
import { CONNECTION_CHANNELS, MARU_SERVER_CHANNELS } from '../../shared/connection'
import { createMaruServerService } from '../server/service'
import { loadConnectionConfig, type SecretBox, type SettingsFile } from './config'
import { loadDeviceRegistry } from './device'
import { registerConnectionIpc } from './ipc'
import type { ProbeBridge } from './probe'

const TOKEN = 'synthetic-secret-token'
const LOCAL_TOKEN = 'synthetic-local-token'
const CF_ID = 'synthetic-cf-id.access'
const CF_SECRET = 'synthetic-cf-secret'
const DEVICE_TOKEN = 'synthetic-device-token'

type Handler = (event: { sender: unknown }, ...args: unknown[]) => unknown

async function setup({
  connect = () => Promise.resolve({ scopes: [], serverVersion: '2026.11.3' }),
}: { connect?: ProbeBridge['connect'] } = {}) {
  const handlers = new Map<string, Handler>()
  const ipc = {
    handle: (channel: string, handler: Handler) => handlers.set(channel, handler),
    removeHandler: (channel: string) => handlers.delete(channel),
  } as unknown as Pick<IpcMain, 'handle' | 'removeHandler'>
  const sent: unknown[] = []
  const webContents = { send: (...args: unknown[]) => sent.push(args) }
  const window = { isDestroyed: () => false, webContents } as unknown as BrowserWindow
  let text: string | null = null
  const file: SettingsFile = { read: () => text, write: (next) => (text = next) }
  const secrets: SecretBox = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (plain) => Buffer.from(Buffer.from(plain).map((byte) => byte ^ 0x5a)),
    decryptStringAsync: async (sealed) => ({
      result: Buffer.from(sealed.map((byte) => byte ^ 0x5a)).toString(),
    }),
  }
  let deviceText: string | null = null
  const devices = await loadDeviceRegistry({
    file: { read: () => deviceText, write: (next) => (deviceText = next) },
    secrets,
  })
  const connection = await loadConnectionConfig({
    file,
    secrets,
    env: {},
    readOpenclawConfig: () => JSON.stringify({ gateway: { auth: { token: LOCAL_TOKEN } } }),
    deviceId: devices.deviceId,
  })
  const probed: {
    url: string
    token: string | undefined
    cloudflareAccess: { clientId: string; clientSecret: string } | undefined
  }[] = []
  const actions: string[] = []
  let serverText: string | null = null
  const pairRequests: string[] = []
  const maruServer = createMaruServerService({
    file: { read: () => serverText, write: (next) => (serverText = next) },
    identity: devices,
    headers: () => undefined,
    fetch: async (url) => {
      pairRequests.push(url)
      return new Response(null, { status: 401 })
    },
    deviceName: 'Maru (desktop)',
    log: () => undefined,
  })
  const dispose = registerConnectionIpc({
    ipc,
    connection,
    devices,
    maruServer,
    getWindow: () => window,
    createProbeBridge: (config) => {
      probed.push(config)
      const bridge: ProbeBridge = {
        onStatus: () => () => undefined,
        connect,
        close: () => Promise.resolve(),
      }
      return bridge
    },
    diagnostics: {
      copy: () => actions.push('copy'),
      openLogs: async () => {
        actions.push('open-logs')
      },
    },
  })
  const fromWindow = { sender: webContents }
  const invoke = (channel: string, ...args: unknown[]) =>
    Promise.resolve(handlers.get(channel)?.(fromWindow, ...args))
  return {
    handlers,
    sent,
    invoke,
    probed,
    actions,
    connection,
    devices,
    dispose,
    fileText: () => text,
    serverText: () => serverText,
    pairRequests,
  }
}

const keepAccess = {
  cfAccessClientId: { kind: 'keep' as const },
  cfAccessClientSecret: { kind: 'keep' as const },
}

describe('connection IPC', () => {
  it('shows this device id but never its private key or device tokens', async () => {
    const h = await setup()
    const store = h.devices.forGateway('wss://gateway.example.com')
    await store.hostDeps.storeDeviceAuthToken?.({
      deviceId: h.devices.deviceId,
      role: 'operator',
      token: DEVICE_TOKEN,
      scopes: [],
    })
    const replies = [
      await h.invoke(CONNECTION_CHANNELS.get),
      await h.invoke(CONNECTION_CHANNELS.save, {
        url: 'wss://gateway.example.com',
        token: { kind: 'keep' },
        ...keepAccess,
      }),
    ]

    expect(replies[0]).toMatchObject({ deviceId: h.devices.deviceId })
    const crossed = JSON.stringify([replies, h.sent])
    expect(crossed).not.toContain('PRIVATE KEY')
    expect(crossed).not.toContain(DEVICE_TOKEN)
  })

  it('reports this device when a test needs pairing', async () => {
    const h = await setup({
      connect: () =>
        Promise.reject(
          Object.assign(new Error('pairing required'), {
            name: 'PairingRequiredError',
            requestId: 'req-1',
          }),
        ),
    })
    const result = await h.invoke(CONNECTION_CHANNELS.test, {
      url: 'wss://gateway.example.com',
      token: { kind: 'keep' },
      ...keepAccess,
    })
    expect(result).toEqual({
      kind: 'pairing-required',
      requestId: 'req-1',
      deviceId: h.devices.deviceId,
    })
  })

  it('never sends a token or Access secret to the renderer', async () => {
    const h = await setup()
    const replies = [
      await h.invoke(CONNECTION_CHANNELS.get),
      await h.invoke(CONNECTION_CHANNELS.test, {
        url: 'wss://gateway.example.com',
        token: { kind: 'replace', value: TOKEN },
        cfAccessClientId: { kind: 'replace', value: CF_ID },
        cfAccessClientSecret: { kind: 'replace', value: CF_SECRET },
      }),
      await h.invoke(CONNECTION_CHANNELS.save, {
        url: 'wss://gateway.example.com',
        token: { kind: 'replace', value: TOKEN },
        cfAccessClientId: { kind: 'replace', value: CF_ID },
        cfAccessClientSecret: { kind: 'replace', value: CF_SECRET },
      }),
      await h.invoke(CONNECTION_CHANNELS.get),
    ]
    h.connection.setStatus({
      kind: 'connected',
      serverVersion: '2026.11.3',
      scopes: [],
      methods: [],
    })

    expect(replies.at(-1)).toMatchObject({
      hasToken: true,
      hasCfAccessClientId: true,
      hasCfAccessClientSecret: true,
      source: 'saved',
    })
    expect(h.sent.length).toBeGreaterThan(0)
    const crossed = JSON.stringify([replies, h.sent])
    expect(crossed).not.toContain(TOKEN)
    expect(crossed).not.toContain(LOCAL_TOKEN)
    expect(crossed).not.toContain(CF_ID)
    expect(crossed).not.toContain(CF_SECRET)
    expect(h.fileText()).not.toContain(TOKEN)
    expect(h.fileText()).not.toContain(CF_SECRET)
  })

  it('tests a draft with the typed token and Access pair without saving them', async () => {
    const h = await setup()
    const result = await h.invoke(CONNECTION_CHANNELS.test, {
      url: 'wss://gateway.example.com',
      token: { kind: 'replace', value: TOKEN },
      cfAccessClientId: { kind: 'replace', value: CF_ID },
      cfAccessClientSecret: { kind: 'replace', value: CF_SECRET },
    })
    expect(result).toEqual({ kind: 'ok', serverVersion: '2026.11.3', scopes: [] })
    expect(h.probed).toEqual([
      {
        url: 'wss://gateway.example.com',
        token: TOKEN,
        cloudflareAccess: { clientId: CF_ID, clientSecret: CF_SECRET },
      },
    ])
    expect(h.fileText()).toBeNull()
  })

  it('rejects malformed drafts and other senders', async () => {
    const h = await setup()
    expect(await h.invoke(CONNECTION_CHANNELS.save, { url: 42 })).toMatchObject({ ok: false })
    expect(
      await h.invoke(CONNECTION_CHANNELS.save, {
        url: 'ws://x',
        token: { kind: 'replace', value: ' ' },
        ...keepAccess,
      }),
    ).toMatchObject({ ok: false })
    expect(
      await h.invoke(CONNECTION_CHANNELS.test, {
        url: 'http://x',
        token: { kind: 'keep' },
        ...keepAccess,
      }),
    ).toMatchObject({ kind: 'invalid' })
    const stranger = await h.handlers.get(CONNECTION_CHANNELS.save)?.(
      { sender: {} },
      { url: 'ws://127.0.0.1:1', token: { kind: 'keep' }, ...keepAccess },
    )
    expect(stranger).toEqual({ ok: false, error: 'Unknown sender.' })
    expect(h.fileText()).toBeNull()
  })

  it('copies diagnostics and opens the log folder only for the app window', async () => {
    const h = await setup()
    await h.invoke(CONNECTION_CHANNELS.copyDiagnostics)
    await h.invoke(CONNECTION_CHANNELS.openLogs)
    await h.handlers.get(CONNECTION_CHANNELS.copyDiagnostics)?.({ sender: {} })
    expect(h.actions).toEqual(['copy', 'open-logs'])
  })

  it('keeps Maru Server off until the app window pairs one', async () => {
    const h = await setup()
    expect(await h.invoke(MARU_SERVER_CHANNELS.get)).toEqual({ url: null, status: { kind: 'off' } })
    const stranger = await h.handlers.get(MARU_SERVER_CHANNELS.pair)?.(
      { sender: {} },
      { url: 'wss://maru.example.com', code: 'ABCDEF' },
    )
    expect(stranger).toEqual({ ok: false, error: 'Unknown sender.' })
    expect(await h.invoke(MARU_SERVER_CHANNELS.pair, { url: 'wss://maru.example.com' })).toEqual({
      ok: false,
      error: 'Enter the server address and the pairing code.',
    })
    expect(
      await h.invoke(MARU_SERVER_CHANNELS.pair, { url: 'wss://maru.example.com', code: 'ABCDEF' }),
    ).toMatchObject({ ok: false, error: expect.stringContaining('unknown, used, or expired') })
    expect(h.pairRequests).toEqual(['https://maru.example.com/pair'])
    expect(h.serverText()).toBeNull()
  })

  it('removes its handlers on dispose', async () => {
    const h = await setup()
    h.dispose()
    expect(h.handlers.size).toBe(0)
  })
})
