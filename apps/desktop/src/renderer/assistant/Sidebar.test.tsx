// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Agent, AssistantApi, AssistantIndex } from '../../shared/assistant'
import { AssistantContext } from './context'
import {
  loadPinnedAgents,
  pinAgent,
  resetPinnedAgentsCache,
  savePinnedAgents,
} from './pinnedAgents'
import { pinnedColumns, Sidebar } from './Sidebar'
import { createAssistantStore } from './store'
import { UiProvider } from './ui'

const agent = (id: string, extra: Partial<Agent> = {}): Agent => ({
  id,
  name: id,
  emoji: null,
  title: `${id} title`,
  isDefault: id === 'chief',
  status: 'idle',
  unread: 0,
  activity: null,
  ...extra,
})

const index: AssistantIndex = {
  connection: {
    kind: 'connected',
    serverVersion: 'test',
    scopes: ['operator.read', 'operator.write', 'operator.admin'],
    methods: ['agents.delete', 'chat.send'],
  },
  agents: [
    agent('chief', { name: 'Chief', status: 'working', activity: 'Reading notes' }),
    agent('research', { name: 'Research', status: 'thinking' }),
    agent('writing', { name: 'Writing' }),
  ],
  sessions: [
    {
      key: 'agent:chief:main',
      agentId: 'chief',
      title: 'Main',
      preview: '',
      updatedAt: 1,
      unread: false,
      running: true,
      briefing: false,
    },
  ],
  routines: [],
}

function stubApi(): AssistantApi {
  return {
    snapshot: vi.fn(async () => ({ index, runs: [], subagents: [] })),
    openSession: vi.fn(async () => []),
    readSession: vi.fn(async () => []),
    send: vi.fn(async () => ({ ok: true as const, runId: 'r' })),
    abort: vi.fn(async () => undefined),
    controls: vi.fn(() => new Promise<never>(() => undefined)),
    patchSession: vi.fn(async () => ({ ok: false as const, error: 'unused' })),
    react: vi.fn(async () => ({ ok: true as const, reactions: [] })),
    listReactions: vi.fn(async () => ({})),
    setRoutineEnabled: vi.fn(async () => ({ ok: true as const })),
    updateRoutineSchedule: vi.fn(async () => ({ ok: true as const })),
    runRoutine: vi.fn(async () => ({ ok: true as const })),
    openRoutineSession: vi.fn(async () => ({ ok: false as const, error: 'No session yet' })),
    deleteAgent: vi.fn(async () => ({ ok: true as const })),
    createGroupSession: vi.fn(async (input) => ({
      ok: true as const,
      sessionKey: input.sessionKey,
    })),
    deleteGroupSession: vi.fn(async () => ({ ok: true as const })),
    setSessionLabel: vi.fn(async () => ({ ok: true as const })),
    agentToAgentPolicy: vi.fn(async () => ({
      ok: true as const,
      policy: { enabled: true, allow: null, canPatch: true },
    })),
    enableAgentToAgent: vi.fn(async () => ({ ok: true as const })),
    requestScopeUpgrade: vi.fn(async () => undefined),
    subscribe: vi.fn(() => () => undefined),
  } satisfies AssistantApi
}

async function renderSidebar(width = 272) {
  const api = stubApi()
  const store = createAssistantStore(api)
  store.start()
  await vi.waitFor(() => expect(store.getState().view?.session?.key).toBe('agent:chief:main'))
  render(
    <AssistantContext.Provider
      value={{
        store,
        platform: 'linux',
        versions: null,
        hasApprovals: false,
        connection: null,
        memory: null,
        jobs: null,
        workers: null,
        workspaceLayout: null,
        modelAccounts: null,
      }}
    >
      <UiProvider container={document.body}>
        <Sidebar
          collapsed={false}
          onOpenSettings={() => {}}
          width={width}
          widthMin={200}
          widthMax={420}
          onWidthChange={() => {}}
          onWidthReset={() => {}}
          onResizeDragChange={() => {}}
        />
      </UiProvider>
    </AssistantContext.Provider>,
  )
  return { api, store }
}

describe('pinnedColumns', () => {
  it('grows with the sidebar width', () => {
    expect(pinnedColumns(220)).toBe(2)
    expect(pinnedColumns(280)).toBe(3)
    expect(pinnedColumns(360)).toBe(4)
  })
})

describe('Sidebar roster', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetPinnedAgentsCache()
  })

  afterEach(() => {
    cleanup()
    window.localStorage.clear()
    resetPinnedAgentsCache()
  })

  it('lists bots without a Recent section and opens the main conversation', async () => {
    const { store } = await renderSidebar()
    expect(screen.queryByRole('region', { name: 'Recent chats' })).toBeNull()
    expect(screen.queryByText('Recent')).toBeNull()
    const research = screen.getByRole('button', { name: /Research/ })
    fireEvent.click(research)
    expect(store.getState().view).toMatchObject({
      agentId: 'research',
      session: { key: 'agent:research:main' },
    })
  })

  it('pins a bot into the grid from the context menu', async () => {
    await renderSidebar()
    const research = screen.getByRole('button', { name: /Research/ })
    fireEvent.contextMenu(research)
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Pin' }))
    expect(loadPinnedAgents()).toEqual(['research'])
    expect(screen.getByRole('group', { name: 'Pinned bots' })).toBeTruthy()
    const pinned = screen.getByRole('group', { name: 'Pinned bots' })
    expect(within(pinned).getByRole('button', { name: /Research/ })).toBeTruthy()
  })

  it('shows Delete bot disabled for the default bot', async () => {
    pinAgent('writing')
    await renderSidebar()
    fireEvent.contextMenu(screen.getByRole('button', { name: /Chief/ }))
    const item = await screen.findByRole('menuitem', { name: 'Delete bot' })
    expect(item.getAttribute('data-disabled')).not.toBeNull()
  })

  it('opens the delete confirm dialog for a non-default bot', async () => {
    savePinnedAgents([])
    await renderSidebar()
    fireEvent.contextMenu(screen.getByRole('button', { name: /Writing/ }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete bot' }))
    expect(await screen.findByRole('heading', { name: 'Delete Writing?' })).toBeTruthy()
    expect(screen.getByText(/Gateway agent/)).toBeTruthy()
  })
})
