import type { BrowserWindow, IpcMain } from 'electron'
import { describe, expect, it } from 'vitest'
import { MARU_SERVER_CHANNELS } from '../../shared/connection'
import { createMaruServerService } from '../server/service'
import type { SecretBox } from './config'
import { loadDeviceRegistry } from './device'
import { registerConnectionIpc } from './ipc'

type Handler = (event: { sender: unknown }, ...args: unknown[]) => unknown

async function setup() {
  const handlers = new Map<string, Handler>()
  const ipc = {
    handle: (channel: string, handler: Handler) => handlers.set(channel, handler),
    removeHandler: (channel: string) => handlers.delete(channel),
  } as unknown as Pick<IpcMain, 'handle' | 'removeHandler'>
  const webContents = { send: () => undefined }
  const window = { isDestroyed: () => false, webContents } as unknown as BrowserWindow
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
  const dispose = registerConnectionIpc({ ipc, maruServer, getWindow: () => window })
  const fromWindow = { sender: webContents }
  const invoke = (channel: string, ...args: unknown[]) =>
    Promise.resolve(handlers.get(channel)?.(fromWindow, ...args))
  return { handlers, invoke, dispose, serverText: () => serverText, pairRequests }
}

describe('connection IPC', () => {
  it('serves only the Maru Server channels', async () => {
    const h = await setup()
    expect([...h.handlers.keys()].sort()).toEqual(
      [MARU_SERVER_CHANNELS.get, MARU_SERVER_CHANNELS.pair, MARU_SERVER_CHANNELS.remove].sort(),
    )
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
