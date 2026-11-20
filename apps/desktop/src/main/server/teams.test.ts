import {
  createDeviceIdentity,
  publicKeyRawBase64Url,
  signDevicePayload,
} from '@chaeyn/maru-openclaw-bridge'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AssistantIndex, AssistantPush } from '../../shared/assistant'
import { teamSessionKey } from '../../shared/teams'
import { createServerAssistant, type ServerAssistant } from './assistant'
import { connectMaruServer, type MaruServerClient } from './client'
import { FakeMaruServer } from './fake-server'
import { mergeRoster } from './roster'

const TEAM = 'desk'
const TEAM_KEY = teamSessionKey('lead', TEAM)

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const EMPTY_INDEX: AssistantIndex = {
  connection: { kind: 'connecting' },
  agents: [],
  sessions: [],
  routines: [],
}

async function setup() {
  const server = await FakeMaruServer.start()
  cleanups.push(() => server.close())
  server.createBot('lead', 'Lead')
  server.createBot('scout', 'Scout')
  server.createBot('writer', 'Writer')
  server.createTeam(TEAM, 'Research desk', 'lead', ['lead', 'scout', 'writer'])
  const keys = createDeviceIdentity()
  const device = server.addDevice(publicKeyRawBase64Url(keys.publicKeyPem))
  const pushes: AssistantPush[] = []
  let ids = 0
  let chat: ServerAssistant | null = null
  const client: MaruServerClient = connectMaruServer({
    url: server.url,
    device,
    sign: (text) => signDevicePayload(keys.privateKeyPem, text),
    headers: () => undefined,
    onStatus: () => undefined,
    onRoster: () => undefined,
    onEvent: (frame) => chat?.apply(frame),
    delay: () => 5,
  })
  cleanups.push(() => client.stop())
  chat = createServerAssistant({
    call: (method, params, answered) => client.call(method, params, answered),
    roster: () => client.roster(),
    emit: (push) => pushes.push(push),
    newId: () => `id-${String(++ids)}`,
  })
  await vi.waitFor(() =>
    expect(client.roster().conversations.some((row) => row.kind === 'team')).toBe(true),
  )
  const sends = () =>
    server.requests.flatMap((request) =>
      request.method === 'conversation.send' ? [request.params] : [],
    )
  return { server, client, chat, pushes, sends }
}

describe('Maru Server teams: members', () => {
  it('lists the team from team.* with its leader and members', async () => {
    const h = await setup()
    const { index } = mergeRoster(EMPTY_INDEX, h.client.roster())
    expect(index.serverTeams).toEqual([
      expect.objectContaining({
        id: TEAM,
        name: 'Research desk',
        coordinatorId: 'lead',
        memberIds: ['lead', 'scout', 'writer'],
        sessionKey: TEAM_KEY,
        backend: 'maru-server',
      }),
    ])
  })

  it('leaves a team out when a member is hidden behind a Gateway bot', async () => {
    const h = await setup()
    const gateway: AssistantIndex = {
      ...EMPTY_INDEX,
      agents: [
        {
          id: 'scout',
          name: 'Scout',
          emoji: null,
          title: null,
          isDefault: true,
          status: 'idle',
          unread: 0,
          activity: null,
        },
      ],
    }
    expect(mergeRoster(gateway, h.client.roster()).index.serverTeams).toBeUndefined()
  })

  it('creates, updates, and deletes a team through team.*', async () => {
    const h = await setup()
    const input = { id: 'pair', name: 'Pair', coordinatorId: 'scout', memberIds: ['scout', 'lead'] }
    expect(await h.chat.createTeam(input)).toEqual({ ok: true })
    await vi.waitFor(() =>
      expect(h.client.roster().conversations.find((row) => row.id === 'pair')?.title).toBe('Pair'),
    )
    expect(
      await h.chat.updateTeam({ ...input, name: 'Pair two', memberIds: ['scout', 'writer'] }),
    ).toEqual({ ok: true })
    await vi.waitFor(() =>
      expect(h.client.roster().conversations.find((row) => row.id === 'pair')).toMatchObject({
        title: 'Pair two',
        members: [
          { bot: 'scout', role: 'leader' },
          { bot: 'writer', role: 'member' },
        ],
      }),
    )
    expect(await h.chat.deleteTeam('pair')).toEqual({ ok: true })
    expect(h.client.roster().conversations.some((row) => row.id === 'pair')).toBe(false)
    const methods = h.server.requests.map((request) => request.method)
    expect(methods.filter((method) => method.startsWith('team.'))).toEqual([
      'team.create',
      'team.update',
      'team.delete',
    ])
  })
})

describe('Maru Server teams: posts', () => {
  it('sends a post that names no bot to the team, where the leader answers', async () => {
    const h = await setup()
    expect(h.chat.isChat(TEAM_KEY)).toBe(true)
    const sent = await h.chat.send({ sessionKey: TEAM_KEY, text: 'What is new?', files: [] })
    expect(sent).toEqual({ ok: true, runId: 'turn-id-1' })
    expect(h.sends()).toEqual([{ conversation: TEAM, id: 'id-1', text: 'What is new?' }])
    h.server.reply('turn-id-1', 'Leader here.')
    await vi.waitFor(() =>
      expect(
        h.pushes.some(
          (push) =>
            push.type === 'message' &&
            push.sessionKey === TEAM_KEY &&
            push.message.text === 'Leader here.',
        ),
      ).toBe(true),
    )
    const runs = h.pushes.flatMap((push) => (push.type === 'run' ? [push.run] : []))
    expect(runs.at(-1)).toMatchObject({ sessionKey: TEAM_KEY, agentId: 'lead', state: 'done' })
    const page = await h.chat.openSession(TEAM_KEY)
    expect(page.messages.map((row) => [row.role, row.text])).toEqual([
      ['user', 'What is new?'],
      ['assistant', 'Leader here.'],
    ])
  })

  it('runs a named member in its own main with the user text and no preamble', async () => {
    const h = await setup()
    await h.chat.send({ sessionKey: TEAM_KEY, text: '@scout find the logs', files: [] })
    expect(h.sends()).toEqual([{ conversation: TEAM, id: 'id-1', text: '@scout find the logs' }])
    expect(h.server.messages(TEAM)).toEqual([])
    const stored = h.server.messages('scout-main')
    expect(stored.map((row) => [row.kind, 'text' in row ? row.text : null])).toEqual([
      ['user', '@scout find the logs'],
    ])
    h.server.reply('turn-id-1', 'Found them.')
    await vi.waitFor(() =>
      expect(
        h.pushes.some(
          (push) =>
            push.type === 'message' &&
            push.sessionKey === 'agent:scout:main' &&
            push.message.text === 'Found them.',
        ),
      ).toBe(true),
    )
    const runs = h.pushes.flatMap((push) => (push.type === 'run' ? [push.run] : []))
    expect(runs.at(-1)).toMatchObject({ sessionKey: 'agent:scout:main', agentId: 'scout' })
  })
})

describe('Maru Server bot-to-bot', () => {
  it('draws a bot-message event row as a message from the sending bot', async () => {
    const h = await setup()
    h.server.botMessage('lead', 'scout', 'Check the deploy.', 'bm-1')
    const page = await h.chat.openSession('agent:scout:main')
    expect(page.messages).toEqual([
      expect.objectContaining({
        id: 'bm-1',
        role: 'user',
        text: 'Check the deploy.',
        provenance: {
          kind: 'inter_session',
          sourceTool: 'bot.message',
          sourceSessionKey: 'agent:lead:main',
        },
      }),
    ])
    h.server.botMessage('scout', 'lead', 'Deploy is green.', 'bm-2')
    await vi.waitFor(() =>
      expect(
        h.pushes.find((push) => push.type === 'message' && push.message.id === 'bm-2'),
      ).toMatchObject({
        sessionKey: 'agent:lead:main',
        message: {
          role: 'user',
          text: 'Deploy is green.',
          provenance: { sourceSessionKey: 'agent:scout:main' },
        },
      }),
    )
  })
})
