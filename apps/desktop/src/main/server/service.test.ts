import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startSshForward } from '@chaeyn/maru-runner'
import { writeFakeSsh } from '@chaeyn/maru-runner/test-support'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FakeMaruServer } from './fake-server'
import { createMaruServerService, readPairedServer } from './service'
import { testDevice } from './test-device'

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const until = (check: () => boolean) =>
  vi.waitFor(() => expect(check()).toBe(true), { timeout: 5000 })

async function setup(
  fakeSshEnv: Record<string, string> = {},
  identity: { publicKey: string; sign(text: string): string } | null = null,
) {
  const server = await FakeMaruServer.start()
  cleanups.push(() => server.close())
  const keys = testDevice()
  const device = server.addDevice(keys.publicKey)
  const dir = await mkdtemp(join(tmpdir(), 'maru-service-'))
  cleanups.push(() => rm(dir, { recursive: true, force: true }))
  const ssh = await writeFakeSsh(dir)
  const pids = join(dir, 'pids')
  const port = Number(new URL(server.url).port)
  let text: string | null = JSON.stringify({ version: 1, server: { url: server.url, device } })
  const file = { read: () => text, write: (next: string) => (text = next) }
  const open = () => {
    const service = createMaruServerService({
      file,
      identity: identity ?? keys,
      headers: () => undefined,
      fetch: (url, init) => fetch(url, init),
      deviceName: 'Maru (desktop)',
      log: () => undefined,
      client: { delay: () => 5 },
      checkMs: 3000,
      forward: (options) =>
        startSshForward({
          ...options,
          ssh,
          env: { ...process.env, FAKE_SSH_PIDS: pids, ...fakeSshEnv },
          delay: () => 20,
        }),
    })
    cleanups.push(() => service.stop())
    return service
  }
  const sshPids = async () =>
    (await readFile(pids, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map(Number)
  const unpair = () => (text = null)
  return { server, device, port, open, unpair, saved: () => JSON.parse(text ?? 'null'), sshPids }
}

describe('readPairedServer', () => {
  const read = (value: unknown) =>
    readPairedServer({ read: () => JSON.stringify(value), write: () => undefined })

  it('reads a version 1 url as an address reach', () => {
    expect(
      read({ version: 1, server: { url: 'wss://maru.example.com', device: 'dev-test-0001' } }),
    ).toEqual({
      reach: { kind: 'address', url: 'wss://maru.example.com' },
      device: 'dev-test-0001',
      previous: null,
    })
  })

  it('reads a version 2 reach and the previous one', () => {
    expect(
      read({
        version: 2,
        server: {
          reach: { kind: 'ssh', host: 'test-box', port: 8787 },
          device: 'dev-test-0001',
          previous: { kind: 'address', url: 'ws://127.0.0.1:8787' },
        },
      }),
    ).toEqual({
      reach: { kind: 'ssh', host: 'test-box', port: 8787 },
      device: 'dev-test-0001',
      previous: { kind: 'address', url: 'ws://127.0.0.1:8787' },
    })
  })

  it('ignores a reach it cannot use', () => {
    for (const reach of [
      { kind: 'ssh', host: '-oProxyCommand=x', port: 8787 },
      { kind: 'ssh', host: 'test-box', port: 0 },
      { kind: 'address', url: 'http://maru.example.com' },
      { kind: 'tunnel' },
    ]) {
      expect(read({ version: 2, server: { reach, device: 'dev-test-0001' } })).toBeNull()
    }
  })
})

describe('Maru Server reach', () => {
  it('connects to a version 1 file as before', async () => {
    const h = await setup()
    const service = h.open()
    expect(service.view().reach).toEqual({ kind: 'address', url: h.server.url })
    await until(() => service.view().status.kind === 'connected')
    expect(service.target()).toEqual({ url: h.server.url, device: h.device })
  })

  it('moves to an ssh reach, saves it after a hello, and reconnects after ssh is killed', async () => {
    const h = await setup()
    const service = h.open()
    await until(() => service.view().status.kind === 'connected')

    const reach = { kind: 'ssh' as const, host: 'test-box', port: h.port }
    const moved = await service.move(reach)
    expect(moved).toMatchObject({ ok: true, view: { reach, status: { kind: 'connected' } } })
    expect(h.saved()).toEqual({
      version: 2,
      server: { reach, device: h.device, previous: { kind: 'address', url: h.server.url } },
    })
    expect(service.target()?.url).toMatch(/^ws:\/\/127\.0\.0\.1:\d+$/)
    expect(service.target()?.url).not.toBe(h.server.url)

    const seen: string[] = []
    service.onView((view) => seen.push(view.status.kind))
    const [first] = await h.sshPids()
    process.kill(first ?? 0, 'SIGKILL')
    await vi.waitFor(async () => expect(await h.sshPids()).toHaveLength(2))
    await until(() => service.view().status.kind === 'connected')
    expect(seen).toContain('reconnecting')
  })

  it('reconnects through ssh after a restart', async () => {
    const h = await setup()
    const first = h.open()
    await first.move({ kind: 'ssh', host: 'test-box', port: h.port })
    first.stop()
    const again = h.open()
    expect(again.view().reach).toEqual({ kind: 'ssh', host: 'test-box', port: h.port })
    await until(() => again.view().status.kind === 'connected')
  })

  it('saves nothing when the ssh host asks for a password', async () => {
    const h = await setup({ FAKE_SSH_MODE: 'password' })
    const service = h.open()
    await until(() => service.view().status.kind === 'connected')
    const before = h.saved()
    expect(await service.move({ kind: 'ssh', host: 'test-box', port: h.port })).toEqual({
      ok: false,
      error: 'ssh to test-box asks for a password. Set up a key, or use an address.',
    })
    expect(h.saved()).toEqual(before)
    expect(service.view()).toMatchObject({
      reach: { kind: 'address', url: h.server.url },
      status: { kind: 'connected' },
    })
  })

  it('saves nothing when the new address fails its hello', async () => {
    const h = await setup()
    const service = h.open()
    await until(() => service.view().status.kind === 'connected')
    const before = h.saved()
    const other = await FakeMaruServer.start()
    cleanups.push(() => other.close())
    expect(await service.move({ kind: 'address', url: other.url })).toEqual({
      ok: false,
      error: 'The server does not know this device. Pair it again.',
    })
    const closed = await FakeMaruServer.start()
    const closedUrl = closed.url
    await closed.close()
    expect(await service.move({ kind: 'address', url: closedUrl })).toMatchObject({
      ok: false,
      error: expect.stringMatching(new RegExp(`^Could not reach ${closedUrl}: `)),
    })
    expect(h.saved()).toEqual(before)
    expect(service.view().status.kind).toBe('connected')
  })
})

describe('pairing through a reach', () => {
  it('pairs through an ssh forward and saves the ssh reach after the hello', async () => {
    const h = await setup()
    h.unpair()
    const service = h.open()
    const reach = { kind: 'ssh' as const, host: 'test-box', port: h.port }
    const paired = await service.pairAt(reach, h.server.issueCode())
    expect(paired).toMatchObject({ ok: true, view: { reach, status: { kind: 'connected' } } })
    expect(h.saved()).toEqual({
      version: 2,
      server: { reach, device: expect.any(String), previous: null },
    })
  })

  it('saves nothing when the first hello after pairing fails', async () => {
    const other = testDevice()
    const h = await setup({}, { publicKey: testDevice().publicKey, sign: other.sign })
    h.unpair()
    const service = h.open()
    const result = await service.pairAt(
      { kind: 'address', url: h.server.url },
      h.server.issueCode(),
    )
    expect(result).toMatchObject({
      ok: false,
      error: expect.stringMatching(/^Paired, but the first connection failed: /),
    })
    expect(h.saved()).toBeNull()
    expect(service.view()).toEqual({ reach: null, status: { kind: 'off' } })
  })

  it('saves nothing when ssh asks for a password', async () => {
    const h = await setup({ FAKE_SSH_MODE: 'password' })
    h.unpair()
    const service = h.open()
    expect(
      await service.pairAt({ kind: 'ssh', host: 'test-box', port: h.port }, h.server.issueCode()),
    ).toEqual({
      ok: false,
      error: 'ssh to test-box asks for a password. Set up a key, or use an address.',
    })
    expect(h.saved()).toBeNull()
  })
})
