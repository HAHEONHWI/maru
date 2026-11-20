// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  Agent,
  AssistantApi,
  AssistantIndex,
  AssistantPush,
  Message,
  SendInput,
} from '../../shared/assistant'
import { SERVER_TEAM, teamSessionKey, type ServerTeam } from '../../shared/teams'
import {
  BOT_GROUPS_KEY,
  createBotGroup,
  followServerTeams,
  getBotGroup,
  loadBotGroups,
  resetBotGroupsCache,
} from './groups'
import { createAssistantStore, selectTimeline, type AssistantState } from './store'

const TEAM_KEY = teamSessionKey('lead', 'desk')

const bot = (id: string, backend?: 'maru-server'): Agent => ({
  id,
  name: id[0]?.toUpperCase() + id.slice(1),
  emoji: null,
  title: null,
  isDefault: false,
  status: 'idle',
  unread: 0,
  activity: null,
  ...(backend ? { backend } : {}),
})

const row = (id: string, role: Message['role'], text: string, timestamp: number): Message => ({
  id,
  role,
  text,
  timestamp,
  attachments: [],
  error: false,
  tool: null,
})

const team: ServerTeam = {
  id: 'desk',
  name: 'Research desk',
  coordinatorId: 'lead',
  memberIds: ['lead', 'scout', 'writer'],
  sessionKey: TEAM_KEY,
  createdAt: 0,
  updatedAt: 0,
  backend: SERVER_TEAM,
}

const index: AssistantIndex = {
  connection: { kind: 'connected' } as AssistantIndex['connection'],
  agents: [
    bot('chief'),
    bot('lead', 'maru-server'),
    bot('scout', 'maru-server'),
    bot('writer', 'maru-server'),
  ],
  sessions: [],
  routines: [],
  serverPaired: true,
  serverTeams: [team],
}

function teamApi(histories: Record<string, Message[]>) {
  let push: (event: AssistantPush) => void = () => undefined
  const api = {
    snapshot: vi.fn(async () => ({ index, runs: [], subagents: [] })),
    openSession: vi.fn(async (key: string | null) => (key ? (histories[key] ?? []) : [])),
    readSession: vi.fn(async (key: string) => histories[key] ?? []),
    send: vi.fn(async (_input: SendInput) => ({ ok: true as const, runId: 'turn-1' })),
    abort: vi.fn(async () => undefined),
    controls: vi.fn(() => new Promise<never>(() => undefined)),
    patchSession: vi.fn(async () => ({ ok: false as const, error: 'unused' })),
    react: vi.fn(async () => ({ ok: true as const, reactions: [] })),
    listReactions: vi.fn(async () => ({})),
    setRoutineEnabled: vi.fn(async () => ({ ok: true as const })),
    updateRoutineSchedule: vi.fn(async () => ({ ok: true as const })),
    runRoutine: vi.fn(async () => ({ ok: true as const })),
    deleteAgent: vi.fn(async () => ({ ok: false as const, error: 'unavailable' })),
    createGroupSession: vi.fn(async (input) => ({
      ok: true as const,
      sessionKey: input.sessionKey,
    })),
    deleteGroupSession: vi.fn(async () => ({ ok: true as const })),
    setSessionLabel: vi.fn(async () => ({ ok: true as const })),
    createTeam: vi.fn(async () => ({ ok: true as const })),
    updateTeam: vi.fn(async () => ({ ok: true as const })),
    deleteTeam: vi.fn(async () => ({ ok: true as const })),
    agentToAgentPolicy: vi.fn(async () => ({
      ok: true as const,
      policy: { enabled: true, allow: null, canPatch: true },
    })),
    enableAgentToAgent: vi.fn(async () => ({ ok: true as const })),
    openRoutineSession: vi.fn(async () => ({ ok: false as const, error: 'No session yet' })),
    requestScopeUpgrade: vi.fn(async () => undefined),
    subscribe: vi.fn((listener: (event: AssistantPush) => void) => {
      push = listener
      return () => undefined
    }),
  } satisfies AssistantApi
  return { api, push: (event: AssistantPush) => push(event) }
}

function bubbles(state: AssistantState) {
  return selectTimeline(state, 10_000).flatMap((item) =>
    item.kind === 'bubble'
      ? [[item.message.id, item.speakerAgentId ?? null, item.message.text] as const]
      : [],
  )
}

async function openTeam(histories: Record<string, Message[]>) {
  const { api, push } = teamApi(histories)
  const store = createAssistantStore(api)
  store.start()
  await vi.waitFor(() => expect(getBotGroup('desk')).toEqual(team))
  store.dispatch({
    type: 'select-group',
    groupId: 'desk',
    coordinatorId: 'lead',
    sessionKey: TEAM_KEY,
  })
  return { api, push, store }
}

afterEach(() => {
  resetBotGroupsCache()
  window.localStorage.clear()
})

describe('server team chat', () => {
  it('takes members from the server and shows the leader answer and a named member answer', async () => {
    const { store, api } = await openTeam({
      [TEAM_KEY]: [row('t1', 'user', 'Status?', 100), row('t2', 'assistant', 'All good.', 200)],
      'agent:scout:main': [
        row('s0', 'user', 'A private note', 50),
        row('s1', 'user', '@scout find the logs', 300),
        row('s2', 'assistant', 'Found them.', 400),
      ],
      'agent:writer:main': [],
    })
    await vi.waitFor(() =>
      expect(bubbles(store.getState())).toEqual([
        ['t1', null, 'Status?'],
        ['t2', 'lead', 'All good.'],
        ['s1', null, '@scout find the logs'],
        ['s2', 'scout', 'Found them.'],
      ]),
    )
    expect(api.readSession).toHaveBeenCalledWith('agent:scout:main')
    expect(api.readSession).toHaveBeenCalledWith('agent:writer:main')
  })

  it('sends the user words with no preamble and no local member list', async () => {
    const { store, api } = await openTeam({ [TEAM_KEY]: [] })
    await store.send('@scout check the deploy', [])
    expect(api.send).toHaveBeenCalledTimes(1)
    expect(api.send.mock.calls[0]?.[0]).toEqual({
      sessionKey: TEAM_KEY,
      text: '@scout check the deploy',
      files: [],
    })
  })

  it('drops the optimistic post once the named member main stores it', async () => {
    const { store, push } = await openTeam({ [TEAM_KEY]: [], 'agent:scout:main': [] })
    await vi.waitFor(() =>
      expect(store.getState().transcripts['agent:scout:main']?.status).toBe('ready'),
    )
    await store.send('@scout check the deploy', [])
    expect(store.getState().outbox[TEAM_KEY]).toHaveLength(1)
    push({
      type: 'message',
      sessionKey: 'agent:scout:main',
      message: row('s1', 'user', '@scout check the deploy', Date.now()),
    })
    expect(store.getState().outbox[TEAM_KEY]).toBeUndefined()
    expect(bubbles(store.getState()).map(([id]) => id)).toEqual(['s1'])
  })

  it('keeps server teams out of the device team list a Gateway team saves', async () => {
    const { store } = await openTeam({})
    expect(store.getState().index.serverTeams).toEqual([team])
    createBotGroup({ name: 'Gateway desk', coordinatorId: 'chief', memberIds: ['chief', 'lead'] })
    const saved = JSON.parse(window.localStorage.getItem(BOT_GROUPS_KEY) ?? '[]') as {
      id: string
    }[]
    expect(saved.map((group) => group.id)).toEqual(['gateway-desk'])
    expect(loadBotGroups().map((group) => group.id)).toEqual(['gateway-desk', 'desk'])
  })

  it('shows a handed-over team once, as the server team with the Gateway session key', () => {
    const gateway = createBotGroup({
      name: 'Ops',
      coordinatorId: 'lead',
      memberIds: ['lead', 'scout'],
    })
    expect(gateway).not.toBeNull()
    const sessionKey = gateway?.sessionKey ?? ''
    const handed: ServerTeam = {
      id: sessionKey,
      name: 'Ops',
      coordinatorId: 'lead',
      memberIds: ['lead', 'scout'],
      sessionKey: teamSessionKey('lead', sessionKey),
      createdAt: 0,
      updatedAt: 0,
      backend: SERVER_TEAM,
    }
    followServerTeams([handed])
    expect(handed.sessionKey).toBe(sessionKey)
    expect(loadBotGroups()).toEqual([handed])
  })
})
