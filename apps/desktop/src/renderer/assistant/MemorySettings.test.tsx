// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Agent, AssistantApi } from '../../shared/assistant'
import type { MemoryApi } from '../../shared/memory'
import { NO_OVERRIDES } from '../../shared/session-settings'
import { AssistantContext } from './context'
import { createFakeMemory } from './fakeMemory'
import { MemorySettings } from './MemorySettings'
import { historyLabel, itemDetail, pickMemoryAgent } from './memorySettingsText'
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
        server: { kind: 'connected' as const },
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

async function renderMemorySettings(options: { agent?: Partial<Agent>; memory?: MemoryApi } = {}) {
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

async function pickType(label: string) {
  fireEvent.keyDown(screen.getByRole('button', { name: /^Memory type:/ }), { key: 'Enter' })
  await act(async () => undefined)
  fireEvent.click(screen.getByRole('menuitemradio', { name: label }))
  await act(async () => undefined)
}

describe('MemorySettings', () => {
  it('lists profile files and memory items for the selected bot', async () => {
    await renderMemorySettings()
    expect(screen.getByRole('button', { name: 'Memory type: Profile' })).toBeTruthy()
    expect(await screen.findByText('USER.md')).toBeTruthy()
    await pickType('Facts')
    expect(await screen.findByText('Staging server hostname is test-box.')).toBeTruthy()
    expect(screen.getByText('As of 2030-01-01')).toBeTruthy()
    expect(screen.getByText('Staging server hostname is old-box.')).toBeTruthy()
    expect(screen.getByText('Replaced by: Staging server hostname is test-box.')).toBeTruthy()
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

  it('shows a Maru Server bot the shared profile and no legacy migration', async () => {
    await renderMemorySettings()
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
    await renderMemorySettings({ memory })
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

  it('counts a missing profile as no file and keeps Delete all off', async () => {
    await renderMemorySettings({ memory: createFakeMemory('empty') })
    expect(await screen.findByText('Not created yet')).toBeTruthy()
    expect(screen.getByText('0 items')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Delete all' }) as HTMLButtonElement).disabled).toBe(
      true,
    )
    expect((screen.getByRole('button', { name: 'Export' }) as HTMLButtonElement).disabled).toBe(
      true,
    )
  })

  it('names the file to delete apart from the dialog title', async () => {
    await renderMemorySettings()
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    const dialog = await screen.findByRole('dialog', { name: 'Delete this file?' })
    expect(within(dialog).getByText('USER.md', { selector: 'code' })).toBeTruthy()
  })

  it('shows empty states on Facts when the bot has no memory items', async () => {
    await renderMemorySettings({ memory: createFakeMemory('empty') })
    await pickType('Facts')
    expect(await screen.findByText('No memory items yet.')).toBeTruthy()
    expect(screen.getByText('No superseded items.')).toBeTruthy()
  })

  it('marks items that do not fit in the Facts section when over budget', async () => {
    await renderMemorySettings({ memory: createFakeMemory('many') })
    await pickType('Facts')
    const badges = await screen.findAllByText('Not in Facts')
    expect(badges.length).toBeGreaterThan(0)
    expect(screen.getByText(/do not fit in the Facts section/)).toBeTruthy()
  })

  it('edits one memory item inline and keeps the whole-file editor available', async () => {
    const memory = createFakeMemory()
    await renderMemorySettings({ memory })
    await pickType('Facts')
    const itemText = await screen.findByText('Staging server hostname is test-box.')
    const row = itemText.closest('li') as HTMLElement
    fireEvent.click(within(row).getByRole('button', { name: 'Edit' }))

    const textBox = within(row).getByLabelText('Memory item text')
    const dateBox = within(row).getByLabelText('As of date (YYYY-MM-DD)')
    fireEvent.change(dateBox, { target: { value: 'bad-date' } })
    fireEvent.click(within(row).getByRole('button', { name: 'Save' }))
    expect((await within(row).findByRole('alert')).textContent).toBe('Enter a date as YYYY-MM-DD.')

    fireEvent.change(textBox, { target: { value: 'Staging server hostname is stage-2.' } })
    fireEvent.change(dateBox, { target: { value: '2030-02-01' } })
    fireEvent.click(within(row).getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Staging server hostname is stage-2.')).toBeTruthy()
    expect(screen.getByText('As of 2030-02-01')).toBeTruthy()

    const factsFile = await memory.read('chief', 'MEMORY.md')
    if ('error' in factsFile) throw new Error(factsFile.error)
    expect(factsFile.content).toContain('- Staging server hostname is stage-2. (as of 2030-02-01)')
    expect(factsFile.content).toContain('- Weekly plan draft is due Wednesday. (as of 2030-01-10)')

    fireEvent.click(screen.getByRole('button', { name: 'Edit file' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('MEMORY.md')).toBeTruthy()
  })

  it('retires an item to Superseded and restores it back to Facts', async () => {
    const memory = createFakeMemory()
    await renderMemorySettings({ memory })
    await pickType('Facts')
    const factsSection = screen.getByRole('region', { name: 'Facts files' })
    const supersededSection = screen.getByRole('region', { name: 'Superseded' })

    const activeRow = (
      await within(factsSection).findByText('Staging server hostname is test-box.')
    ).closest('li') as HTMLElement
    fireEvent.click(within(activeRow).getByRole('button', { name: 'Retire' }))

    expect(
      await within(supersededSection).findByText('Staging server hostname is test-box.'),
    ).toBeTruthy()
    expect(within(factsSection).queryByText('Staging server hostname is test-box.')).toBeNull()

    const retiredRow = within(supersededSection)
      .getByText('Staging server hostname is test-box.')
      .closest('li') as HTMLElement
    fireEvent.click(within(retiredRow).getByRole('button', { name: 'Restore' }))

    expect(
      await within(factsSection).findByText('Staging server hostname is test-box.'),
    ).toBeTruthy()
    expect(within(supersededSection).queryByText('Staging server hostname is test-box.')).toBeNull()
  })

  it('reloads and alerts on conflict when facts changed on the server before retire', async () => {
    const memory = createFakeMemory()
    await renderMemorySettings({ memory })
    await pickType('Facts')
    const factsSection = screen.getByRole('region', { name: 'Facts files' })
    const activeRow = (
      await within(factsSection).findByText('Staging server hostname is test-box.')
    ).closest('li') as HTMLElement

    const current = await memory.read('chief', 'MEMORY.md')
    if ('error' in current) throw new Error(current.error)
    const serverEdit = await memory.save({
      agentId: 'chief',
      name: 'MEMORY.md',
      content: `${current.content}- Server added a fresh item. (as of 2030-03-01)\n`,
      expectedHash: current.hash,
    })
    expect(serverEdit.ok).toBe(true)

    fireEvent.click(within(activeRow).getByRole('button', { name: 'Retire' }))

    expect((await within(factsSection).findByRole('alert')).textContent).toBe(
      'Changed on Maru Server. Reloaded the latest copy.',
    )
    expect(await within(factsSection).findByText('Server added a fresh item.')).toBeTruthy()
    expect(within(factsSection).getByText('Staging server hostname is test-box.')).toBeTruthy()
  })

  it('rolls back facts and alerts on conflict when superseded.md changed on the server during retire', async () => {
    const memory = createFakeMemory()
    await renderMemorySettings({ memory })
    await pickType('Facts')
    const factsSection = screen.getByRole('region', { name: 'Facts files' })
    const supersededSection = screen.getByRole('region', { name: 'Superseded' })
    const activeRow = (
      await within(factsSection).findByText('Staging server hostname is test-box.')
    ).closest('li') as HTMLElement

    const currentSuperseded = await memory.read('chief', 'memory/superseded.md')
    if ('error' in currentSuperseded) throw new Error(currentSuperseded.error)
    const serverEdit = await memory.save({
      agentId: 'chief',
      name: 'memory/superseded.md',
      content: `${currentSuperseded.content}- Remote retired item. (as of 2029-05-01) (superseded 2030-03-01)\n`,
      expectedHash: currentSuperseded.hash,
    })
    expect(serverEdit.ok).toBe(true)

    fireEvent.click(within(activeRow).getByRole('button', { name: 'Retire' }))

    expect((await within(factsSection).findByRole('alert')).textContent).toBe(
      'Changed on Maru Server. Reloaded the latest copy.',
    )
    expect(within(factsSection).getByText('Staging server hostname is test-box.')).toBeTruthy()
    expect(await within(supersededSection).findByText('Remote retired item.')).toBeTruthy()
  })

  it('rolls back superseded.md and alerts on conflict when facts changed on the server during restore', async () => {
    const memory = createFakeMemory()
    await renderMemorySettings({ memory })
    await pickType('Facts')
    const factsSection = screen.getByRole('region', { name: 'Facts files' })
    const supersededSection = screen.getByRole('region', { name: 'Superseded' })
    const retiredRow = (
      await within(supersededSection).findByText('Staging server hostname is old-box.')
    ).closest('li') as HTMLElement

    const currentFacts = await memory.read('chief', 'MEMORY.md')
    if ('error' in currentFacts) throw new Error(currentFacts.error)
    const serverEdit = await memory.save({
      agentId: 'chief',
      name: 'MEMORY.md',
      content: `${currentFacts.content}- Server added a note during restore. (as of 2030-03-02)\n`,
      expectedHash: currentFacts.hash,
    })
    expect(serverEdit.ok).toBe(true)

    fireEvent.click(within(retiredRow).getByRole('button', { name: 'Restore' }))

    expect((await within(factsSection).findByRole('alert')).textContent).toBe(
      'Changed on Maru Server. Reloaded the latest copy.',
    )
    expect(
      await within(factsSection).findByText('Server added a note during restore.'),
    ).toBeTruthy()
    expect(within(supersededSection).getByText('Staging server hostname is old-box.')).toBeTruthy()
  })

  it('reloads and alerts on conflict when superseded.md changed on the server before restore', async () => {
    const memory = createFakeMemory()
    await renderMemorySettings({ memory })
    await pickType('Facts')
    const factsSection = screen.getByRole('region', { name: 'Facts files' })
    const supersededSection = screen.getByRole('region', { name: 'Superseded' })
    const retiredRow = (
      await within(supersededSection).findByText('Staging server hostname is old-box.')
    ).closest('li') as HTMLElement

    const currentSuperseded = await memory.read('chief', 'memory/superseded.md')
    if ('error' in currentSuperseded) throw new Error(currentSuperseded.error)
    const serverEdit = await memory.save({
      agentId: 'chief',
      name: 'memory/superseded.md',
      content: `${currentSuperseded.content}- Another retired fact. (superseded 2030-03-03)\n`,
      expectedHash: currentSuperseded.hash,
    })
    expect(serverEdit.ok).toBe(true)

    fireEvent.click(within(retiredRow).getByRole('button', { name: 'Restore' }))

    expect((await within(factsSection).findByRole('alert')).textContent).toBe(
      'Changed on Maru Server. Reloaded the latest copy.',
    )
    expect(await within(supersededSection).findByText('Another retired fact.')).toBeTruthy()
    expect(within(factsSection).queryByText('Staging server hostname is old-box.')).toBeNull()
  })
})

describe('pickMemoryAgent', () => {
  const ids = ['chief', 'ops']

  it('keeps the bot the user picked', () => {
    expect(pickMemoryAgent(ids, 'ops', 'chief')).toBe('ops')
  })

  it('opens on the current bot before the first one', () => {
    expect(pickMemoryAgent(ids, '', 'ops')).toBe('ops')
  })

  it('falls back to the first bot when the pick or the current bot is gone', () => {
    expect(pickMemoryAgent(ids, 'gone', 'also-gone')).toBe('chief')
    expect(pickMemoryAgent([], '', undefined)).toBe('')
  })
})

describe('historyLabel', () => {
  it('reads as a sentence for one file', () => {
    expect(historyLabel({ action: 'save', name: 'MEMORY.md', type: 'facts' })).toBe(
      'Saved MEMORY.md',
    )
    expect(historyLabel({ action: 'undo', name: 'USER.md', type: 'profile' })).toBe('Undid USER.md')
  })

  it('names the type instead of the internal marker for a whole type', () => {
    expect(historyLabel({ action: 'clear', name: '*:work', type: 'work' })).toBe(
      'Cleared all Work files',
    )
  })
})

describe('itemDetail', () => {
  it('says a missing file is not created yet', () => {
    expect(itemDetail({ missing: true, size: null, updatedAtMs: null })).toBe('Not created yet')
  })

  it('shows size and time for a file', () => {
    expect(itemDetail({ missing: false, size: 2048, updatedAtMs: null })).toBe('2.0 KB · —')
  })
})
