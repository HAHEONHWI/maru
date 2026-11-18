// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AssistantApi, AssistantIndex } from '../../shared/assistant'
import type { MemoryApi, MemorySnapshot } from '../../shared/memory'
import { AssistantApp } from './AssistantPanel'
import { createFakeMemory } from './fakeMemory'

afterEach(cleanup)

const now = Date.now()

const index: AssistantIndex = {
  connection: { kind: 'connected', serverVersion: 'test', scopes: [], methods: [] },
  agents: [
    {
      id: 'chief',
      name: 'Chief',
      emoji: null,
      title: null,
      isDefault: true,
      status: 'idle',
      unread: 0,
      activity: null,
    },
  ],
  sessions: [
    {
      key: 'agent:chief:main',
      agentId: 'chief',
      title: 'Weekly plan',
      preview: '',
      updatedAt: now,
      unread: false,
      unreadCount: 0,
      readThrough: null,
      running: false,
      briefing: false,
    },
  ],
  routines: [],
}

function stubAssistant(): AssistantApi {
  return {
    snapshot: vi.fn(async () => ({ index, runs: [], subagents: [] })),
    openSession: vi.fn(async () => []),
    readSession: vi.fn(async () => []),
    send: vi.fn(async () => ({ ok: true as const, runId: 'run-1' })),
    abort: vi.fn(async () => undefined),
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
    agentToAgentPolicy: vi.fn(async () => ({
      ok: true as const,
      policy: { enabled: true, allow: null, canPatch: true },
    })),
    enableAgentToAgent: vi.fn(async () => ({ ok: true as const })),
    openRoutineSession: vi.fn(async () => ({ ok: false as const, error: 'No session yet' })),
    requestScopeUpgrade: vi.fn(async () => undefined),
    controls: vi.fn(() => new Promise<never>(() => undefined)),
    patchSession: vi.fn(async () => ({ ok: false as const, error: 'unused' })),
    subscribe: vi.fn(() => () => undefined),
  }
}

async function renderWithMemory(memory: MemoryApi) {
  render(
    <AssistantApp
      api={stubAssistant()}
      platform="linux"
      versions={null}
      hasApprovals={false}
      connection={null}
      memory={memory}
    />,
  )
  await screen.findByRole('button', { name: 'Chief, Idle' })
  const toggle = screen.queryByRole('button', { name: 'Show activity' })
  if (toggle) fireEvent.click(toggle)
  // Radix Tabs selects on mouseDown, not click (jsdom).
  fireEvent.mouseDown(await screen.findByRole('tab', { name: 'Memory' }))
}

describe('MemoryPanel', () => {
  it('shows profile and notes for the selected agent', async () => {
    await renderWithMemory(createFakeMemory())
    expect(await screen.findByRole('heading', { name: /USER\.md/ })).toBeTruthy()
    expect(screen.getByRole('heading', { name: /MEMORY\.md/ })).toBeTruthy()
    expect(screen.getByText(/Call the user Test Person/)).toBeTruthy()
    expect(screen.getByText(/test-box/)).toBeTruthy()
    expect(screen.getByRole('heading', { name: /Recent journal/ })).toBeTruthy()
  })

  it('edits MEMORY.md, confirms save, and keeps the new text', async () => {
    const memory = createFakeMemory()
    const save = vi.spyOn(memory, 'save')
    await renderWithMemory(memory)

    const notes = (await screen.findByRole('heading', { name: /MEMORY\.md/ })).closest(
      'section',
    ) as HTMLElement
    fireEvent.click(within(notes).getByRole('button', { name: 'Edit' }))
    const editor = within(notes).getByRole('textbox', { name: 'Edit MEMORY.md' })
    fireEvent.change(editor, { target: { value: '- Staging host is test-box. (2030-01-12)\n' } })
    fireEvent.click(within(notes).getByRole('button', { name: 'Save' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))

    await vi.waitFor(() =>
      expect(save).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          agentId: 'chief',
          name: 'MEMORY.md',
          content: '- Staging host is test-box. (2030-01-12)\n',
        }),
      ),
    )
    expect(await within(notes).findByText('Saved.')).toBeTruthy()
  })

  it('shows a read-only reason when the Gateway scope cannot write', async () => {
    const loaded = await createFakeMemory().load('chief')
    if ('error' in loaded) throw new Error(loaded.error)
    const reason =
      'Read-only: the Gateway granted operator.write, but saving agent files needs operator.admin.'
    const snapshot: MemorySnapshot = {
      ...loaded,
      access: { canWrite: false, reason },
    }
    const memory: MemoryApi = {
      ...createFakeMemory(),
      load: vi.fn(async () => snapshot),
      save: vi.fn(async () => ({ ok: false as const, code: 'forbidden' as const, reason })),
    }
    await renderWithMemory(memory)
    expect(await screen.findByText(/saving agent files needs operator\.admin/i)).toBeTruthy()
    const notes = screen
      .getByRole('heading', { name: /MEMORY\.md/ })
      .closest('section') as HTMLElement
    expect(
      (within(notes).getByRole('button', { name: 'Edit' }) as HTMLButtonElement).disabled,
    ).toBe(true)
  })

  it('reloads the file when the Gateway reports a conflict', async () => {
    const loaded = await createFakeMemory().load('chief')
    if ('error' in loaded) throw new Error(loaded.error)
    const memory: MemoryApi = {
      ...createFakeMemory(),
      load: vi.fn(async () => loaded),
      save: vi.fn(async () => ({
        ok: false as const,
        code: 'conflict' as const,
        file: {
          ...loaded.notes,
          content: '- Staging host is test-box. (2030-01-15)\n',
          hash: 'c'.repeat(64),
        },
      })),
    }
    await renderWithMemory(memory)

    const notes = (await screen.findByRole('heading', { name: /MEMORY\.md/ })).closest(
      'section',
    ) as HTMLElement
    fireEvent.click(within(notes).getByRole('button', { name: 'Edit' }))
    fireEvent.change(within(notes).getByRole('textbox', { name: 'Edit MEMORY.md' }), {
      target: { value: '- local draft\n' },
    })
    fireEvent.click(within(notes).getByRole('button', { name: 'Save' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))

    expect(await within(notes).findByText(/Changed on the Gateway/)).toBeTruthy()
    expect(within(notes).getByText(/2030-01-15/)).toBeTruthy()
  })
})
