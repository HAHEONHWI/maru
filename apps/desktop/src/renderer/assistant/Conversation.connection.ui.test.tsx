// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  Agent,
  AssistantApi,
  AssistantIndex,
  ConnectionState,
  Session,
} from '../../shared/assistant'
import type { MaruServerStatus } from '../../shared/connection'
import { Conversation } from './Conversation'
import { AssistantContext } from './context'
import { resetBotGroupsCache } from './groups'
import { createAssistantStore } from './store'
import { UiProvider } from './ui'

const GATEWAY_OFFLINE: ConnectionState = {
  kind: 'unavailable',
  problem: { code: 'unreachable', detail: 'connect ECONNREFUSED' },
}

const GATEWAY_ONLINE: ConnectionState = {
  kind: 'connected',
  serverVersion: 'test',
  scopes: ['operator.read', 'operator.write'],
  methods: ['chat.send'],
}

function bot(id: string, name: string, backend?: 'maru-server'): Agent {
  return {
    id,
    name,
    emoji: null,
    title: null,
    isDefault: id === 'chief',
    status: 'idle',
    unread: 0,
    activity: null,
    ...(backend ? { backend } : {}),
  }
}

function mainSession(agentId: string): Session {
  return {
    key: `agent:${agentId}:main`,
    agentId,
    title: 'Main',
    preview: '',
    updatedAt: 1,
    unread: false,
    unreadCount: 0,
    readThrough: null,
    running: false,
    briefing: false,
  }
}

function makeIndex(connection: ConnectionState, server: MaruServerStatus): AssistantIndex {
  return {
    connection,
    agents: [bot('chief', 'Chief'), bot('helper', 'Helper', 'maru-server')],
    sessions: [mainSession('chief'), mainSession('helper')],
    routines: [],
    serverPaired: true,
    server,
  }
}

function stubApi(index: AssistantIndex): AssistantApi {
  return {
    snapshot: vi.fn(async () => ({ index, runs: [], subagents: [] })),
    openSession: vi.fn(async () => []),
    readSession: vi.fn(async () => ({ messages: [], hasMore: false })),
    send: vi.fn(async () => ({ ok: true as const, runId: 'r1' })),
    abort: vi.fn(async () => undefined),
    controls: vi.fn(() => new Promise<never>(() => undefined)),
    patchSession: vi.fn(async () => ({ ok: false as const, error: 'unused' })),
    react: vi.fn(async () => ({ ok: true as const, reactions: [] })),
    listReactions: vi.fn(async () => ({})),
    setRoutineEnabled: vi.fn(async () => ({ ok: true as const })),
    updateRoutineSchedule: vi.fn(async () => ({ ok: true as const })),
    runRoutine: vi.fn(async () => ({ ok: true as const })),
    openRoutineSession: vi.fn(async () => ({ ok: false as const, error: 'none' })),
    deleteAgent: vi.fn(async () => ({ ok: true as const })),
    createGroupSession: vi.fn(async (input) => ({
      ok: true as const,
      sessionKey: input.sessionKey,
    })),
    deleteGroupSession: vi.fn(async () => ({ ok: true as const })),
    setSessionLabel: vi.fn(async () => ({ ok: true as const })),
    agentToAgentPolicy: vi.fn(async () => ({
      ok: true as const,
      policy: { enabled: true, allow: null, canPatch: false },
    })),
    enableAgentToAgent: vi.fn(async () => ({ ok: true as const })),
    requestScopeUpgrade: vi.fn(async () => undefined),
    subscribe: vi.fn(() => () => undefined),
  }
}

async function openChat(agentId: string, index: AssistantIndex) {
  const api = stubApi(index)
  const store = createAssistantStore(api)
  store.start()
  await vi.waitFor(() => expect(store.getState().index.agents).toHaveLength(2))
  store.dispatch({ type: 'select-agent', agentId })
  await vi.waitFor(() => expect(store.getState().view?.session?.key).toBe(`agent:${agentId}:main`))
  render(
    <AssistantContext.Provider
      value={{
        store,
        platform: 'linux',
        versions: null,
        hasApprovals: false,
        connection: null,
        memory: null,
        workers: null,
        workspaceLayout: null,
        modelAccounts: null,
      }}
    >
      <UiProvider container={null}>
        <Conversation onOpenConnection={vi.fn()} />
      </UiProvider>
    </AssistantContext.Provider>,
  )
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Hello' } })
  return { api, send: screen.getByRole<HTMLButtonElement>('button', { name: 'Send' }) }
}

function banner(): string {
  return document.querySelector('.connection-banner')?.textContent ?? ''
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  resetBotGroupsCache()
  vi.restoreAllMocks()
})

describe('Conversation connection gate', () => {
  it('enables a server bot composer with the Gateway offline and the server connected', async () => {
    const { api, send } = await openChat(
      'helper',
      makeIndex(GATEWAY_OFFLINE, { kind: 'connected' }),
    )
    expect(send.disabled).toBe(false)
    expect(document.querySelector('.connection-banner')).toBeNull()
    fireEvent.click(send)
    await waitFor(() => expect(api.send).toHaveBeenCalled())
    expect(vi.mocked(api.send).mock.calls[0]?.[0]).toMatchObject({
      sessionKey: 'agent:helper:main',
      text: 'Hello',
    })
  })

  it('disables a server bot composer when the server is disconnected and names Maru Server', async () => {
    const { send } = await openChat(
      'helper',
      makeIndex(GATEWAY_ONLINE, { kind: 'reconnecting', retryInMs: 2000, reason: 'socket closed' }),
    )
    expect(send.disabled).toBe(true)
    expect(banner()).toContain('Maru Server is offline. Reconnecting…')
    expect(banner()).toContain('socket closed')
    expect(banner()).not.toContain('Gateway')
  })

  it('names Maru Server when the server refuses this device', async () => {
    const { send } = await openChat(
      'helper',
      makeIndex(GATEWAY_OFFLINE, {
        kind: 'refused',
        code: 'revoked',
        reason: 'This device was removed on the server.',
      }),
    )
    expect(send.disabled).toBe(true)
    expect(banner()).toContain('Maru Server refused this device.')
    expect(screen.getByRole('button', { name: 'Connection settings' })).toBeTruthy()
  })

  it('keeps a Gateway bot on the Gateway connection', async () => {
    const offline = await openChat('chief', makeIndex(GATEWAY_OFFLINE, { kind: 'connected' }))
    expect(offline.send.disabled).toBe(true)
    expect(banner()).toContain('Can’t reach the Gateway.')
    cleanup()

    const online = await openChat(
      'chief',
      makeIndex(GATEWAY_ONLINE, { kind: 'reconnecting', retryInMs: 2000, reason: 'socket closed' }),
    )
    expect(online.send.disabled).toBe(false)
    expect(document.querySelector('.connection-banner')).toBeNull()
  })
})
