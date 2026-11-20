// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Agent, AssistantApi } from '../../shared/assistant'
import type { MemoryApi } from '../../shared/memory'
import { NO_OVERRIDES } from '../../shared/session-settings'
import { AssistantContext } from './context'
import { createFakeMemory } from './fakeMemory'
import { MemorySettings } from './MemorySettings'
import { createAssistantStore } from './store'
import { UiProvider } from './ui'

afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

function assistantApi(agent: Partial<Agent> = {}): AssistantApi {
  return {
    snapshot: vi.fn(async () => ({
      index: {
        connection: {
          kind: 'connected' as const,
          serverVersion: 'test',
          scopes: ['operator.admin'],
          methods: [],
        },
        agents: [
          {
            id: 'chief',
            name: 'Chief',
            emoji: null,
            title: null,
            isDefault: true,
            status: 'idle' as const,
            unread: 0,
            activity: null,
            ...agent,
          },
        ],
        sessions: [],
        routines: [],
      },
      runs: [],
      subagents: [],
    })),
    openSession: vi.fn(async () => []),
    readSession: vi.fn(async () => []),
    send: vi.fn(async () => ({ ok: true as const, runId: 'r' })),
    abort: vi.fn(async () => undefined),
    react: vi.fn(async () => ({ ok: true as const, reactions: [] })),
    listReactions: vi.fn(async () => ({})),
    setRoutineEnabled: vi.fn(async () => ({ ok: true as const })),
    updateRoutineSchedule: vi.fn(async () => ({ ok: true as const })),
    runRoutine: vi.fn(async () => ({ ok: true as const })),
    openRoutineSession: vi.fn(async () => ({ ok: false as const, error: 'No session yet' })),
    deleteAgent: vi.fn(async () => ({ ok: false as const, error: 'unavailable' })),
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
    controls: vi.fn(async () => ({
      models: [],
      settings: NO_OVERRIDES,
      defaults: {
        model: null,
        thinkingLevel: null,
        thinkingLevels: [],
        permissionMode: null,
      },
    })),
    patchSession: vi.fn(async () => ({
      ok: true as const,
      view: {
        models: [],
        settings: NO_OVERRIDES,
        defaults: {
          model: null,
          thinkingLevel: null,
          thinkingLevels: [],
          permissionMode: null,
        },
      },
    })),
    subscribe: vi.fn(() => () => undefined),
  }
}

async function renderMemorySettings(
  options: { agent?: Partial<Agent>; memory?: MemoryApi } = {},
) {
  const store = createAssistantStore(assistantApi(options.agent))
  store.start()
  await act(async () => {
    await Promise.resolve()
  })
  render(
    <AssistantContext.Provider
      value={{
        store,
        platform: 'linux',
        versions: null,
        hasApprovals: false,
        connection: null,
        memory: options.memory ?? createFakeMemory(),
        workers: null,
        modelAccounts: null,
        workspaceLayout: null,
      }}
    >
      <UiProvider container={null}>
        <MemorySettings />
      </UiProvider>
    </AssistantContext.Provider>,
  )
  await act(async () => undefined)
}

/** The type picker is the app's select menu (Radix dropdown), not a row of chips. */
async function pickType(label: string) {
  fireEvent.keyDown(screen.getByRole('button', { name: /^Memory type:/ }), { key: 'Enter' })
  await act(async () => undefined)
  fireEvent.click(screen.getByRole('menuitemradio', { name: label }))
  await act(async () => undefined)
}

describe('MemorySettings', () => {
  it('lists profile files for the selected bot', async () => {
    await renderMemorySettings()
    expect(screen.getByRole('button', { name: 'Memory type: Profile' })).toBeTruthy()
    expect(await screen.findByText('USER.md')).toBeTruthy()
    await pickType('Facts')
    expect(await screen.findByText('MEMORY.md')).toBeTruthy()
  })

  it('requires typed confirmation before delete all', async () => {
    await renderMemorySettings()
    await pickType('Facts')
    const deleteAll = await screen.findByRole('button', { name: 'Delete all' })
    fireEvent.click(deleteAll)
    const dialog = await screen.findByRole('dialog')
    expect(
      (within(dialog).getByRole('button', { name: 'Delete' }) as HTMLButtonElement).disabled,
    ).toBe(true)
    fireEvent.change(within(dialog).getByLabelText(/Type Facts/i), {
      target: { value: 'Facts' },
    })
    expect(
      (within(dialog).getByRole('button', { name: 'Delete' }) as HTMLButtonElement).disabled,
    ).toBe(false)
  })

  it('changes episodic retention locally', async () => {
    await renderMemorySettings()
    await pickType('Episodic')
    fireEvent.click(await screen.findByRole('radio', { name: '30 days' }))
    expect(screen.getByRole('radio', { name: '30 days' }).getAttribute('aria-checked')).toBe('true')
  })

  it('shows a Maru Server bot the shared profile and no OpenClaw migration', async () => {
    await renderMemorySettings({ agent: { backend: 'maru-server' } })
    expect(await screen.findByText('Every Maru Server bot reads this one profile.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Run migration' })).toBeNull()
  })

  it('reports a failed save in place and keeps the edited text', async () => {
    const memory = createFakeMemory()
    memory.save = vi.fn(async () => ({
      ok: false as const,
      code: 'error' as const,
      reason: 'Maru Server is not connected',
    }))
    await renderMemorySettings({ agent: { backend: 'maru-server' }, memory })
    fireEvent.click(await screen.findByRole('button', { name: 'View' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Edit' }))
    const editor = within(dialog).getByRole('textbox')
    fireEvent.change(editor, { target: { value: 'Likes green tea.' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))

    expect((await within(dialog).findByRole('alert')).textContent).toBe(
      'Not saved: Maru Server is not connected',
    )
    expect((within(dialog).getByRole('textbox') as HTMLTextAreaElement).value).toBe(
      'Likes green tea.',
    )
  })

  it('picks the bot with the app select menu, not a native select', async () => {
    await renderMemorySettings()
    expect(document.querySelector('select')).toBeNull()
    expect(screen.getByRole('button', { name: /^Bot: / })).toBeTruthy()
  })
})
