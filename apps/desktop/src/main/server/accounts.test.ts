import { generateKeyPairSync, sign as signBytes } from 'node:crypto'
import type { Account } from '@chaeyn/maru-protocol'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MaruServerStatus } from '../../shared/connection'
import { createServerAccountsService, signInPhaseOf, type ServerAccountSource } from './accounts'
import { connectMaruServer, type MaruServerClient } from './client'
import { FakeMaruServer } from './fake-server'

function testIdentity() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const jwk = publicKey.export({ format: 'jwk' })
  if (typeof jwk.x !== 'string') throw new Error('missing Ed25519 public key')
  return {
    publicKey: jwk.x,
    sign: (text: string) =>
      signBytes(null, Buffer.from(text, 'utf8'), privateKey).toString('base64url'),
  }
}

function sourceForClient(
  serverId: string,
  url: string,
  client: MaruServerClient,
  statusRef: { current: MaruServerStatus },
  onEventListeners: Set<
    (frame: Parameters<Parameters<ServerAccountSource['onEvent']>[0]>[0]) => void
  >,
  onStatusListeners: Set<() => void>,
): ServerAccountSource {
  return {
    serverId,
    url: () => url,
    isConnected: () => statusRef.current.kind === 'connected',
    call: (method, params, answered) => client.call(method, params, answered),
    onEvent: (listener) => {
      onEventListeners.add(listener)
      return () => onEventListeners.delete(listener)
    },
    onStatusChange: (listener) => {
      onStatusListeners.add(listener)
      return () => onStatusListeners.delete(listener)
    },
  }
}

describe('createServerAccountsService', () => {
  const servers: FakeMaruServer[] = []
  const clients: MaruServerClient[] = []

  afterEach(async () => {
    for (const client of clients.splice(0)) client.stop()
    for (const server of servers.splice(0)) await server.close()
  })

  async function connectServer(serverId: string, primaryName: string) {
    const server = await FakeMaruServer.start()
    servers.push(server)
    server.setPrimaryDevice(primaryName)
    const identity = testIdentity()
    const device = server.addDevice(identity.publicKey)
    const statusRef: { current: MaruServerStatus } = { current: { kind: 'connecting' } }
    const eventListeners = new Set<
      (frame: Parameters<Parameters<ServerAccountSource['onEvent']>[0]>[0]) => void
    >()
    const statusListeners = new Set<() => void>()
    const client = connectMaruServer({
      url: server.url,
      device,
      sign: identity.sign,
      headers: () => undefined,
      onStatus: (next) => {
        statusRef.current = next
        for (const listener of statusListeners) listener()
      },
      onRoster: () => undefined,
      onEvent: (frame) => {
        for (const listener of eventListeners) listener(frame)
      },
      delay: () => 25,
    })
    clients.push(client)
    const source = sourceForClient(
      serverId,
      server.url,
      client,
      statusRef,
      eventListeners,
      statusListeners,
    )
    return { server, client, source }
  }

  it('merges accounts from two connected servers and updates live on account events', async () => {
    const mac = await connectServer('mac', 'This Mac')
    const gpu = await connectServer('gpu', 'GPU server')

    const macPlan: Account = {
      kind: 'chatgpt',
      id: 'chatgpt-mac',
      label: 'alex@example.com',
      status: 'signed-in',
      skipUntil: null,
      error: null,
      clientId: 'oaiapp_mac',
    }
    const gpuPlan: Account = {
      kind: 'chatgpt',
      id: 'chatgpt-gpu',
      label: 'alex@example.com',
      status: 'signed-in',
      skipUntil: null,
      error: null,
      clientId: 'oaiapp_gpu',
    }
    const workPlan: Account = {
      kind: 'chatgpt',
      id: 'chatgpt-work',
      label: 'team@example.com',
      status: 'signed-in',
      skipUntil: null,
      error: null,
      clientId: 'oaiapp_work',
    }

    mac.server.setAccount(macPlan)
    gpu.server.setAccount(gpuPlan)
    gpu.server.setAccount(workPlan)

    const service = createServerAccountsService({ sources: [mac.source, gpu.source] })
    try {
      await vi.waitFor(() => {
        const snap = service.snapshot()
        expect(snap.accounts).toHaveLength(2)
        const personal = snap.accounts.find((item) => item.label === 'alex@example.com')
        expect(personal?.devices.map((device) => device.deviceName)).toEqual([
          'GPU server',
          'This Mac',
        ])
        expect(personal?.tone).toBe('ok')
      })

      gpu.server.setAccount({
        ...gpuPlan,
        status: 'usage-limit-reached',
        error: 'Usage limit reached',
      })

      await vi.waitFor(() => {
        const personal = service
          .snapshot()
          .accounts.find((item) => item.label === 'alex@example.com')
        expect(personal?.tone).toBe('warn')
        expect(personal?.statusLabel).toBe('Usage limit reached')
        expect(
          personal?.devices.find((device) => device.deviceName === 'GPU server')?.statusLabel,
        ).toBe('Usage limit reached')
      })

      const signOut = await service.signOut({ serverId: 'gpu', accountId: 'chatgpt-gpu' })
      expect(signOut.ok).toBe(true)

      await vi.waitFor(() => {
        const personal = service
          .snapshot()
          .accounts.find((item) => item.label === 'alex@example.com')
        expect(personal?.tone).toBe('ok')
        expect(
          personal?.devices.find((device) => device.deviceName === 'GPU server')?.statusLabel,
        ).toBe('Signed out')
      })
    } finally {
      service.stop()
    }
  })

  it('adds and tests an API key account without logging the key', async () => {
    const home = await connectServer('home', 'Home server')
    const logs: string[] = []
    const service = createServerAccountsService({
      sources: [home.source],
      log: (message) => logs.push(message),
    })
    try {
      await vi.waitFor(() => {
        expect(service.snapshot().servers[0]?.connected).toBe(true)
      })

      const secretKey = 'sk-synthetic-canary-do-not-log-12345'
      const added = await service.add({
        serverId: 'home',
        kind: 'api-key',
        id: 'anthropic-main',
        label: 'Anthropic backup',
        provider: 'anthropic',
        apiKey: secretKey,
      })
      expect(added.ok).toBe(true)

      await vi.waitFor(() => {
        const card = service.snapshot().accounts.find((item) => item.label === 'Anthropic backup')
        expect(card?.tone).toBe('muted')
        expect(card?.statusLabel).toBe('Unknown')
      })

      const tested = await service.test({ serverId: 'home', accountId: 'anthropic-main' })
      expect(tested.ok).toBe(true)

      await vi.waitFor(() => {
        const card = service.snapshot().accounts.find((item) => item.label === 'Anthropic backup')
        expect(card?.tone).toBe('ok')
        expect(card?.statusLabel).toBe('OK')
      })

      expect(JSON.stringify(service.snapshot())).not.toContain(secretKey)
      expect(logs.join('\n')).not.toContain(secretKey)
    } finally {
      service.stop()
    }
  })
})

describe('signInPhaseOf', () => {
  it('waits for a pasted code, or for the browser when the server sends a user code', () => {
    expect(signInPhaseOf({ url: 'https://example.com/code' })).toEqual({
      phase: 'waiting-for-code',
      url: 'https://example.com/code',
    })
    expect(signInPhaseOf({ url: 'https://example.com/device', userCode: 'WXYZ-2345' })).toEqual({
      phase: 'waiting-for-browser',
      url: 'https://example.com/device',
      code: 'WXYZ-2345',
    })
  })
})
