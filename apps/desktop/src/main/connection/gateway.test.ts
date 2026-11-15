import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import type { Bridge } from '@chaeyn/maru-openclaw-bridge'
import { afterEach, describe, expect, it } from 'vitest'
import type { SecretBox, SettingsFile } from './config'
import { loadDeviceRegistry } from './device'
import { openGatewayBridge } from './gateway'

type FakeSocket = {
  send(text: string): void
  on(event: 'message', listener: (raw: Buffer) => void): void
  close(code: number, reason: string): void
  terminate(): void
}

type FakeServer = {
  clients: Set<FakeSocket>
  on(event: 'connection', listener: (socket: FakeSocket) => void): void
  once(event: 'listening', listener: () => void): void
  address(): AddressInfo
  close(callback: () => void): void
}

// `ws` ships no type declarations, so the test types the small part it uses.
const { WebSocketServer } = createRequire(import.meta.url)('ws') as {
  WebSocketServer: new (options: { host: string; port: number }) => FakeServer
}

type ConnectParams = {
  client: { id: string; mode: string; displayName?: string }
  role: string
  scopes: string[]
  device?: { id: string }
}

type Answer = { ok: true; payload: unknown } | { ok: false; error: unknown }

const GATEWAY_TOKEN = 'synthetic-gateway-token'
const DEVICE_TOKEN = 'synthetic-device-token'

const xor = (bytes: Uint8Array) => Buffer.from(bytes.map((byte) => byte ^ 0x5a))
const secrets: SecretBox = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (plain) => xor(Buffer.from(plain)),
  decryptStringAsync: async (sealed) => ({ result: xor(sealed).toString() }),
}

const pairingRequired: Answer = {
  ok: false,
  error: {
    code: 'NOT_PAIRED',
    message: 'pairing required',
    details: { code: 'PAIRING_REQUIRED', requestId: 'req-1', reason: 'not-paired' },
  },
}

const helloOk = (scopes: string[]): Answer => ({
  ok: true,
  payload: {
    type: 'hello-ok',
    protocol: 3,
    server: { version: '2026.11.3', connId: 'conn-1' },
    features: { methods: [], events: [] },
    snapshot: {},
    policy: { tickIntervalMs: 30_000 },
    auth: { role: 'operator', scopes, deviceToken: DEVICE_TOKEN },
  },
})

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const step of cleanup.splice(0).reverse()) await step()
})

async function fakeGateway(answer: (params: ConnectParams) => Answer) {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await new Promise<void>((resolve) => server.once('listening', resolve))
  const connects: ConnectParams[] = []
  server.on('connection', (socket) => {
    socket.send(
      JSON.stringify({
        type: 'event',
        event: 'connect.challenge',
        payload: { nonce: 'nonce-1', ts: Date.now() },
      }),
    )
    socket.on('message', (raw) => {
      const frame = JSON.parse(raw.toString()) as {
        type: string
        id: string
        method: string
        params: ConnectParams
      }
      if (frame.type !== 'req' || frame.method !== 'connect') return
      connects.push(frame.params)
      const reply = answer(frame.params)
      socket.send(JSON.stringify({ type: 'res', id: frame.id, ...reply }))
      if (!reply.ok) socket.close(1008, 'connect failed')
    })
  })
  cleanup.push(
    () =>
      new Promise((resolve) => {
        for (const client of server.clients) client.terminate()
        server.close(() => resolve())
      }),
  )
  const { port } = server.address()
  return { url: `ws://127.0.0.1:${String(port)}`, connects }
}

function memoryFile() {
  let text: string | null = null
  const file: SettingsFile = { read: () => text, write: (next) => (text = next) }
  return { file, text: () => text }
}

function open(url: string, registry: Awaited<ReturnType<typeof loadDeviceRegistry>>): Bridge {
  const bridge = openGatewayBridge(
    { url, token: GATEWAY_TOKEN, cloudflareAccess: undefined },
    registry,
  )
  cleanup.push(() => bridge.close())
  return bridge
}

describe('openGatewayBridge', () => {
  it('connects as the Maru desktop UI with the shared device and only operator scopes', async () => {
    const gateway = await fakeGateway(() => pairingRequired)
    const registry = await loadDeviceRegistry({ file: memoryFile().file, secrets })

    const first = open(gateway.url, registry)
    const seen: string[] = []
    first.onStatus((status) => seen.push(status.kind))
    await expect(first.connect()).rejects.toMatchObject({
      name: 'PairingRequiredError',
      requestId: 'req-1',
    })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(seen).toEqual(['connecting', 'pairing-required'])
    await expect(open(gateway.url, registry).connect()).rejects.toMatchObject({
      name: 'PairingRequiredError',
    })

    expect(gateway.connects).toHaveLength(2)
    for (const params of gateway.connects) {
      expect(params.client).toMatchObject({
        id: 'gateway-client',
        mode: 'ui',
        displayName: 'Maru (desktop)',
      })
      expect(params.role).toBe('operator')
      expect([...params.scopes].sort()).toEqual([
        'operator.admin',
        'operator.approvals',
        'operator.read',
        'operator.write',
      ])
      expect(params.device?.id).toBe(registry.deviceId)
    }
  })

  it('keeps the device token the Gateway issues, sealed, for the next launch', async () => {
    const gateway = await fakeGateway((params) => helloOk(params.scopes))
    const disk = memoryFile()
    const registry = await loadDeviceRegistry({ file: disk.file, secrets })

    await open(gateway.url, registry).connect()

    const relaunched = await loadDeviceRegistry({ file: disk.file, secrets })
    const stored = relaunched
      .forGateway(gateway.url)
      .hostDeps.loadDeviceAuthToken?.({ deviceId: relaunched.deviceId, role: 'operator' })
    expect(relaunched.deviceId).toBe(registry.deviceId)
    expect(stored).toMatchObject({ token: DEVICE_TOKEN })
    expect(disk.text()).not.toContain(DEVICE_TOKEN)
  })

  it('can open with approved scopes only when falling back from a scope upgrade', async () => {
    const approved = ['operator.read', 'operator.write', 'operator.approvals']
    const gateway = await fakeGateway((params) => helloOk(params.scopes))
    const registry = await loadDeviceRegistry({ file: memoryFile().file, secrets })
    const bridge = openGatewayBridge(
      { url: gateway.url, token: GATEWAY_TOKEN, cloudflareAccess: undefined },
      registry,
      { scopes: approved },
    )
    cleanup.push(() => bridge.close())

    const info = await bridge.connect()
    expect([...info.scopes].sort()).toEqual([...approved].sort())
    expect(gateway.connects[0]?.scopes).toEqual(approved)
  })
})
