import { EVENT_NAMES, type EventFrame } from '@chaeyn/maru-protocol'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { connectMaruServer, type MaruServerClient, type MaruServerClientOptions } from './client'
import { FakeMaruServer } from './fake-server'
import { testDevice } from './test-device'

const servers: FakeMaruServer[] = []
const clients: MaruServerClient[] = []

afterEach(async () => {
  for (const client of clients.splice(0)) client.stop()
  for (const server of servers.splice(0)) await server.close()
})

const until = (check: () => boolean) => vi.waitFor(() => expect(check()).toBe(true))

async function connect(
  server: FakeMaruServer,
  patch: Partial<MaruServerClientOptions> = {},
  onEvent?: (frame: EventFrame) => void,
) {
  const keys = testDevice()
  const device = server.addDevice(keys.publicKey)
  const client = connectMaruServer({
    url: server.url,
    device,
    sign: (text) => keys.sign(text),
    headers: () => undefined,
    onStatus: () => undefined,
    onRoster: () => undefined,
    onEvent,
    delay: () => 5,
    ...patch,
  })
  clients.push(client)
  return client
}

describe('release check', () => {
  it('names the server when the server is below the desktop floor', async () => {
    const server = await FakeMaruServer.start()
    servers.push(server)
    server.peer = { version: '0.0.9', minDesktop: '0.1.0' }
    const client = await connect(server)
    await until(() => client.status().kind === 'refused')
    expect(client.status()).toMatchObject({
      kind: 'refused',
      code: 'version_mismatch',
      reason: expect.stringContaining('Update Maru Server to 0.1.0'),
    })
  })

  it('names the app when the desktop is below the server floor', async () => {
    const server = await FakeMaruServer.start()
    servers.push(server)
    server.peer = { version: '0.2.0', minDesktop: '0.2.0' }
    const client = await connect(server, { appVersion: '0.1.0' })
    await until(() => client.status().kind === 'refused')
    const status = client.status()
    expect(status.kind).toBe('refused')
    if (status.kind === 'refused') {
      expect(status.reason).toContain('Update Maru to 0.2.0')
      expect(status.reason).toContain('This app is 0.1.0')
    }
  })

  it('names the server when the server has no release method', async () => {
    const server = await FakeMaruServer.start()
    servers.push(server)
    server.peer = 'missing'
    const client = await connect(server)
    await until(() => client.status().kind === 'refused')
    expect(client.status()).toMatchObject({
      code: 'version_mismatch',
      reason: expect.stringContaining('did not report a release version'),
    })
  })

  it('applies an event that arrives while the release check is in flight', async () => {
    const server = await FakeMaruServer.start()
    servers.push(server)
    server.hold('app.version')
    const events: EventFrame[] = []
    const client = await connect(server, {}, (frame) => events.push(frame))
    await until(() => server.requests.some((request) => request.method === 'app.version'))
    server.createBot('alpha')
    server.release('app.version')
    await until(() => client.status().kind === 'connected')
    await until(() => events.some((frame) => frame.event === 'bot'))
    expect(client.roster().bots.map((bot) => bot.id)).toContain('alpha')
  })
})

describe('feature negotiation', () => {
  it('refuses a method the server does not list without sending it', async () => {
    const server = await FakeMaruServer.start()
    servers.push(server)
    server.features = ['hello', 'app.version', 'bot.list']
    const client = await connect(server)
    await until(() => client.status().kind === 'connected')
    await expect(client.call('vault.status', {})).rejects.toMatchObject({
      name: 'FeatureMissingError',
      missing: { side: 'server', feature: 'vault.status' },
      message: 'This needs a newer Maru Server. Update Maru Server.',
    })
    expect(server.requests.some((request) => request.method === 'vault.status')).toBe(false)
  })

  it('maps unknown_method from a server that lists nothing to the same error', async () => {
    const server = await FakeMaruServer.start()
    servers.push(server)
    server.withoutMethods.add('vault.status')
    const client = await connect(server)
    await until(() => client.status().kind === 'connected')
    await expect(client.call('vault.status', {})).rejects.toMatchObject({
      name: 'FeatureMissingError',
      message: 'This needs a newer Maru Server. Update Maru Server.',
    })
  })

  it('reports the event kinds it reads to a server that lists features.report', async () => {
    const server = await FakeMaruServer.start()
    servers.push(server)
    server.features = ['hello', 'app.version', 'features.report', 'bot.list']
    const client = await connect(server)
    await until(() => server.requests.some((request) => request.method === 'features.report'))
    const report = server.requests.find((request) => request.method === 'features.report')
    expect(report?.params).toEqual({ events: EVENT_NAMES })
    await until(() => client.status().kind === 'connected')
    expect(client.status()).toEqual({ kind: 'connected', features: server.features })
  })

  it('reports nothing to a server that does not list features.report', async () => {
    for (const features of [null, ['hello', 'app.version', 'bot.list']]) {
      const server = await FakeMaruServer.start()
      servers.push(server)
      server.features = features
      const client = await connect(server)
      await until(() => client.status().kind === 'connected')
      expect(server.requests.some((request) => request.method === 'features.report')).toBe(false)
    }
  })
})
