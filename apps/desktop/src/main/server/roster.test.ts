import {
  createDeviceIdentity,
  publicKeyRawBase64Url,
  signDevicePayload,
} from '@chaeyn/maru-openclaw-bridge'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Agent, AssistantIndex } from '../../shared/assistant'
import { FakeMaruServer } from './fake-server'
import { mergeRoster } from './roster'
import { createMaruServerService } from './service'

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function gatewayAgent(id: string): Agent {
  return {
    id,
    name: `Gateway ${id}`,
    emoji: null,
    title: null,
    isDefault: id === 'main',
    status: 'idle',
    unread: 0,
    activity: null,
  }
}

const gatewayIndex: AssistantIndex = {
  connection: { kind: 'connecting' },
  agents: [gatewayAgent('main'), gatewayAgent('shared-id')],
  sessions: [],
  routines: [],
}

async function pairedService() {
  const server = await FakeMaruServer.start()
  cleanups.push(() => server.close())
  const keys = createDeviceIdentity()
  let text: string | null = null
  const open = () => {
    const service = createMaruServerService({
      file: { read: () => text, write: (next) => (text = next) },
      identity: {
        publicKey: publicKeyRawBase64Url(keys.publicKeyPem),
        sign: (payload) => signDevicePayload(keys.privateKeyPem, payload),
      },
      headers: () => undefined,
      fetch: (url, init) => fetch(url, init),
      deviceName: 'Maru (desktop)',
      log: () => undefined,
      client: { delay: () => 5 },
    })
    cleanups.push(() => service.stop())
    return service
  }
  return { server, service: open(), file: () => text, restart: open }
}

const until = (check: () => boolean) => vi.waitFor(() => expect(check()).toBe(true))

describe('roster merge with a Maru Server', () => {
  it('is off by default and lists only Gateway bots', async () => {
    const { service } = await pairedService()
    expect(service.view()).toEqual({ url: null, status: { kind: 'off' } })
    expect(mergeRoster(gatewayIndex, service.roster()).index).toBe(gatewayIndex)
  })

  it('pairs with a code, connects, and lists server bots after Gateway bots', async () => {
    const { server, service, file } = await pairedService()
    server.createBot('helper', 'Helper')
    server.createBot('shared-id', 'Server twin')
    server.setUnread('helper-main', 2)

    const paired = await service.pair({ url: server.url, code: server.issueCode() })
    expect(paired).toMatchObject({ ok: true, view: { url: server.url } })
    expect(JSON.parse(file() ?? '{}')).toMatchObject({ version: 1, server: { url: server.url } })
    await until(() => service.view().status.kind === 'connected')
    await until(() => service.roster().bots.length === 2)

    const merged = mergeRoster(gatewayIndex, service.roster())
    expect(merged.index.agents.map((agent) => [agent.id, agent.backend ?? 'gateway'])).toEqual([
      ['main', 'gateway'],
      ['shared-id', 'gateway'],
      ['helper', 'maru-server'],
    ])
    expect(merged.index.agents.find((agent) => agent.id === 'helper')).toMatchObject({
      name: 'Helper',
      emoji: '🤖',
      title: 'Helper',
      unread: 2,
    })
    expect(merged.shadowed).toEqual(['shared-id'])
    expect(merged.index.agents.find((agent) => agent.id === 'shared-id')?.name).toBe(
      'Gateway shared-id',
    )
  })

  it('gives each shown server bot its main chat and flags a paired server', async () => {
    const { server, service } = await pairedService()
    server.createBot('helper', 'Helper')
    server.createBot('shared-id', 'Server twin')
    await service.pair({ url: server.url, code: server.issueCode() })
    await until(() => service.roster().bots.length === 2)

    const merged = mergeRoster(gatewayIndex, service.roster(), { kind: 'connected' })
    expect(merged.index.serverPaired).toBe(true)
    expect(merged.index.server).toEqual({ kind: 'connected' })
    expect(merged.index.sessions.map((session) => [session.key, session.agentId])).toEqual([
      ['agent:helper:main', 'helper'],
    ])
    expect(mergeRoster(gatewayIndex, { bots: [], conversations: [] }).index.serverPaired).toBe(
      undefined,
    )
  })

  it('orders and previews a server chat by its last row, live from conversation events', async () => {
    const { server, service } = await pairedService()
    server.createBot('helper', 'Helper')
    await service.pair({ url: server.url, code: server.issueCode() })
    await until(() => service.roster().bots.length === 1)
    const chat = () => mergeRoster(gatewayIndex, service.roster()).index.sessions.at(-1)
    expect(chat()).toMatchObject({ preview: '', updatedAt: Date.parse('2026-01-02T03:04:05.000Z') })

    server.userMessage('helper-main', 'q', 'Plan the week\nwith details')
    await until(() => chat()?.preview === 'Plan the week')
    const lastAt = service.roster().conversations[0]?.lastAt ?? ''
    expect(chat()?.updatedAt).toBe(Date.parse(lastAt))
    expect(chat()?.updatedAt).toBeGreaterThan(Date.parse('2026-01-02T03:04:05.000Z'))
  })

  it('updates the roster as server bots change and empties it on remove', async () => {
    const { server, service } = await pairedService()
    const rosters: string[][] = []
    service.onRoster((roster) => rosters.push(roster.bots.map((bot) => bot.id)))
    await service.pair({ url: server.url, code: server.issueCode() })
    await until(() => service.view().status.kind === 'connected')
    server.createBot('helper')
    await until(() => service.roster().bots.length === 1)
    server.deleteBot('helper')
    await until(() => service.roster().bots.length === 0)

    expect(service.remove()).toEqual({ url: null, status: { kind: 'off' } })
    expect(rosters.at(-1)).toEqual([])
    expect(mergeRoster(gatewayIndex, service.roster()).index.agents).toHaveLength(2)
  })

  it('refuses a used code and keeps the setting off', async () => {
    const { server, service, file } = await pairedService()
    const code = server.issueCode()
    await service.pair({ url: server.url, code })
    service.remove()
    const again = await service.pair({ url: server.url, code })
    expect(again).toMatchObject({
      ok: false,
      error: expect.stringContaining('unknown, used, or expired'),
    })
    expect(service.view().url).toBeNull()
    expect(JSON.parse(file() ?? '{}')).toEqual({ version: 1, server: null })
  })

  it('reconnects to a saved server on start', async () => {
    const h = await pairedService()
    await h.service.pair({ url: h.server.url, code: h.server.issueCode() })
    h.server.createBot('helper')
    await until(() => h.service.roster().bots.length === 1)
    h.service.stop()

    const next = h.restart()
    expect(next.view()).toMatchObject({ url: h.server.url, status: { kind: 'connecting' } })
    await until(() => next.roster().bots.length === 1)
    expect(h.server.hellos.map((hello) => hello.lastSeq)).toEqual([null, null])
  })
})
