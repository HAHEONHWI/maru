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

function renderDialog(api: AssistantApi, onClose = vi.fn()) {
  const store = createAssistantStore(api)
  store.start()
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
        workers: null,
      }}
    >
      <UiProvider container={document.body}>
        <NewBotDialog onClose={onClose} />
      </UiProvider>
    </AssistantContext.Provider>,
  )
  return { store, onClose }
}

function createButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: 'Create' }) as HTMLButtonElement
}

describe('NewBotDialog', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('creates a bot from the name and avatar only', async () => {
    const api = stubApi()
    const { store, onClose } = renderDialog(api)
    await vi.waitFor(() => expect(store.getState().index.agents).toHaveLength(1))
    const setAppearance = vi.spyOn(agentAppearanceStore, 'set').mockResolvedValue(undefined)

    expect(screen.queryByText('Title / role')).toBeNull()
    expect(screen.queryByText('Model')).toBeNull()
    expect(screen.queryByText('Starting instructions')).toBeNull()
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.queryByRole('textbox', { name: 'Title / role' })).toBeNull()
    expect(screen.getByRole('heading', { name: 'New bot' })).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Name' }).getAttribute('placeholder')).toBe(
      'Name your bot',
    )

    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), {
      target: { value: 'Analyst' },
    })
    fireEvent.click(screen.getByRole('radio', { name: 'Star' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Color 3' }))
    fireEvent.click(createButton())

    await vi.waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    await vi.waitFor(() => expect(api.createAgent).toHaveBeenCalledWith({ name: 'Analyst' }))
    expect(api.controls).not.toHaveBeenCalled()
    await vi.waitFor(() =>
      expect(setAppearance).toHaveBeenCalledWith(
        'analyst',
        expect.objectContaining({ avatarId: 'star', colorSlot: 3 }),
      ),
    )
    await vi.waitFor(() =>
      expect(store.getState().view).toMatchObject({ kind: 'agent', agentId: 'analyst' }),
    )
  })

  it('keeps Create disabled until a name is entered, and Enter creates', async () => {
    const api = stubApi()
    const { store, onClose } = renderDialog(api)
    await vi.waitFor(() => expect(store.getState().index.agents).toHaveLength(1))

    const name = screen.getByRole('textbox', { name: 'Name' })
    expect(createButton().disabled).toBe(true)

    fireEvent.change(name, { target: { value: '   ' } })
    expect(createButton().disabled).toBe(true)
    fireEvent.keyDown(name, { key: 'Enter' })
    expect(api.createAgent).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.change(name, { target: { value: 'Analyst' } })
    expect(createButton().disabled).toBe(false)
    fireEvent.keyDown(name, { key: 'Enter' })

    await vi.waitFor(() => expect(api.createAgent).toHaveBeenCalledWith({ name: 'Analyst' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('cancels on Escape without creating', async () => {
    const api = stubApi()
    const { store, onClose } = renderDialog(api)
    await vi.waitFor(() => expect(store.getState().index.agents).toHaveLength(1))

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })

    expect(onClose).toHaveBeenCalledTimes(1)
    expect(api.createAgent).not.toHaveBeenCalled()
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
    const { store, onClose } = renderDialog(api)
    await vi.waitFor(() => expect(store.getState().index.agents).toHaveLength(1))

    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), {
      target: { value: 'Analyst' },
    })
    fireEvent.click(createButton())

    await vi.waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    await vi.waitFor(() =>
      expect(listToasts()[0]?.message).toContain('This Gateway does not advertise agents.create.'),
    )
  })
})
