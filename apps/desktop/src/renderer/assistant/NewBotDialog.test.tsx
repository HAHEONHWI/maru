// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AssistantApi, AssistantIndex } from '../../shared/assistant'
import { NO_OVERRIDES } from '../../shared/session-settings'
import { agentAppearanceStore } from './agentAppearance'
import { AssistantContext } from './context'
import { NewBotDialog } from './NewBotDialog'
import { createAssistantStore } from './store'
import { UiProvider } from './ui'

const index: AssistantIndex = {
  connection: {
    kind: 'connected',
    serverVersion: 'test',
    scopes: ['operator.read', 'operator.write', 'operator.admin'],
    methods: ['agents.create', 'chat.send', 'models.list'],
  },
  agents: [
    {
      id: 'chief',
      name: 'Chief',
      emoji: null,
      title: 'Coordinator',
      isDefault: true,
      status: 'idle',
      unread: 0,
      activity: null,
    },
  ],
  sessions: [],
  routines: [],
}

function stubApi(overrides: Partial<AssistantApi> = {}): AssistantApi {
  return {
    snapshot: vi.fn(async () => ({ index, runs: [], subagents: [] })),
    openSession: vi.fn(async () => []),
    readSession: vi.fn(async () => []),
    send: vi.fn(async () => ({ ok: true as const, runId: 'r' })),
    abort: vi.fn(async () => undefined),
    controls: vi.fn(async () => ({
      models: [
        {
          ref: 'anthropic/claude-sonnet-5-5',
          name: 'Claude Sonnet 5.5',
          unavailable: null,
          thinkingLevels: [],
          thinkingDefault: null,
        },
      ],
      settings: NO_OVERRIDES,
      defaults: {
        model: 'anthropic/claude-sonnet-5-5',
        thinkingLevel: null,
        thinkingLevels: [],
        permissionMode: 'guarded' as const,
      },
    })),
    patchSession: vi.fn(async () => ({ ok: false as const, error: 'unused' })),
    react: vi.fn(async () => ({ ok: true as const, reactions: [] })),
    listReactions: vi.fn(async () => ({})),
    setRoutineEnabled: vi.fn(async () => ({ ok: true as const })),
    updateRoutineSchedule: vi.fn(async () => ({ ok: true as const })),
    runRoutine: vi.fn(async () => ({ ok: true as const })),
    openRoutineSession: vi.fn(async () => ({ ok: false as const, error: 'none' })),
    createAgent: vi.fn(async () => ({ ok: true as const, agentId: 'analyst' })),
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
    ...overrides,
  }
}

describe('NewBotDialog', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('creates a bot with name, title, model, instructions, and avatar appearance', async () => {
    const api = stubApi()
    const store = createAssistantStore(api)
    store.start()
    await vi.waitFor(() => expect(store.getState().index.agents).toHaveLength(1))
    const setAppearance = vi.spyOn(agentAppearanceStore, 'set').mockResolvedValue(undefined)
    const onClose = vi.fn()

    render(
      <AssistantContext.Provider
        value={{
          store,
          platform: 'darwin',
          versions: null,
          hasApprovals: false,
          connection: null,
          memory: null,
          workspaceLayout: null,
          modelAccounts: null,
          jobs: null,
          workers: null,
        }}
      >
        <UiProvider container={document.body}>
          <NewBotDialog onClose={onClose} />
        </UiProvider>
      </AssistantContext.Provider>,
    )

    await screen.findByRole('option', { name: 'Claude Sonnet 5.5' })

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Analyst' } })
    fireEvent.change(screen.getByLabelText('Title / role'), {
      target: { value: 'Market research' },
    })
    fireEvent.change(screen.getByLabelText('Model'), {
      target: { value: 'anthropic/claude-sonnet-5-5' },
    })
    fireEvent.change(screen.getByLabelText('Starting instructions'), {
      target: { value: 'Cite primary filings.' },
    })
    fireEvent.click(screen.getByRole('radio', { name: 'Color 3' }))
    fireEvent.click(screen.getByRole('button', { name: 'Create bot' }))

    await vi.waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    await vi.waitFor(() =>
      expect(api.createAgent).toHaveBeenCalledWith({
        name: 'Analyst',
        title: 'Market research',
        model: 'anthropic/claude-sonnet-5-5',
        instructions: 'Cite primary filings.',
      }),
    )
    await vi.waitFor(() =>
      expect(setAppearance).toHaveBeenCalledWith(
        'analyst',
        expect.objectContaining({ colorSlot: 3 }),
      ),
    )
    await vi.waitFor(() =>
      expect(store.getState().view).toMatchObject({ kind: 'agent', agentId: 'analyst' }),
    )
  })

  it('closes immediately and toasts when the Gateway rejects bot creation', async () => {
    const { listToasts, resetToasts } = await import('./toasts')
    resetToasts()
    const api = stubApi({
      createAgent: vi.fn(async () => ({
        ok: false as const,
        error: 'This Gateway does not advertise agents.create.',
      })),
    })
    const store = createAssistantStore(api)
    store.start()
    await vi.waitFor(() => expect(store.getState().index.agents).toHaveLength(1))
    const onClose = vi.fn()

    render(
      <AssistantContext.Provider
        value={{
          store,
          platform: 'darwin',
          versions: null,
          hasApprovals: false,
          connection: null,
          memory: null,
          workspaceLayout: null,
          modelAccounts: null,
          jobs: null,
          workers: null,
        }}
      >
        <UiProvider container={document.body}>
          <NewBotDialog onClose={onClose} />
        </UiProvider>
      </AssistantContext.Provider>,
    )

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Analyst' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create bot' }))

    await vi.waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    await vi.waitFor(() =>
      expect(listToasts()[0]?.message).toContain('This Gateway does not advertise agents.create.'),
    )
  })
})
