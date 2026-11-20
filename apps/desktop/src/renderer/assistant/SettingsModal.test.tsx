// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AssistantApi } from '../../shared/assistant'
import { NO_OVERRIDES, type ControlsView } from '../../shared/session-settings'
import { AssistantContext } from './context'
import { appearanceStore, chatDefaultsStore } from './settings'
import { SettingsModal } from './SettingsModal'
import type { SettingsSection } from './Sidebar'
import { createAssistantStore } from './store'
import { UiProvider } from './ui'

afterEach(() => {
  cleanup()
  chatDefaultsStore.set(NO_OVERRIDES)
  delete (window as { maru?: unknown }).maru
})

const VIEW: ControlsView = {
  models: [
    {
      ref: 'acme/model-a',
      name: 'Model A',
      unavailable: null,
      thinkingLevels: [{ id: 'high', label: 'high' }],
      thinkingDefault: null,
    },
  ],
  settings: NO_OVERRIDES,
  defaults: {
    model: 'acme/model-a',
    thinkingLevel: null,
    thinkingLevels: [],
    permissionMode: null,
  },
}

function api(): AssistantApi {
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
    deleteAgent: vi.fn(async () => ({ ok: false as const, error: 'unavailable' })),
    openRoutineSession: vi.fn(async () => ({ ok: false as const, error: 'No session yet' })),
    controls: vi.fn(async () => VIEW),
    patchSession: vi.fn(async () => ({ ok: true as const, view: VIEW })),
    subscribe: vi.fn(() => () => undefined),
  }
}

async function renderSettings(section: SettingsSection = 'general') {
  const store = createAssistantStore(api())
  store.start()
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
      }}
    >
      <UiProvider container={null}>
        <SettingsModal
          section={section}
          versions={null}
          connection={null}
          onSectionChange={vi.fn()}
          onClose={vi.fn()}
        />
      </UiProvider>
    </AssistantContext.Provider>,
  )
  await act(async () => undefined)
}

const root = document.documentElement
const savedAppearance = () => JSON.parse(window.localStorage.getItem('maru.appearance') ?? 'null')

describe('SettingsModal', () => {
  it('switches the theme on <html> and remembers the choice', async () => {
    await renderSettings()

    fireEvent.click(screen.getByRole('radio', { name: 'Light' }))
    expect(root.dataset['theme']).toBe('light')
    expect(screen.getByRole('radio', { name: 'Light' }).getAttribute('aria-checked')).toBe('true')

    fireEvent.click(screen.getByRole('radio', { name: 'Dark' }))
    expect(root.dataset['theme']).toBe('dark')
    expect(savedAppearance()).toMatchObject({ theme: 'dark' })
  })

  it('follows the OS color scheme when set to System', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-color-scheme: dark)' ? false : true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    await renderSettings()

    fireEvent.click(screen.getByRole('radio', { name: 'System' }))
    expect(root.dataset['theme']).toBe('light')
    vi.unstubAllGlobals()
  })

  it('applies a swatch or a valid custom hex as the accent', async () => {
    await renderSettings()

    fireEvent.click(screen.getByRole('radio', { name: 'Green' }))
    expect(root.style.getPropertyValue('--accent')).toBe('#3fbf7f')

    const hex = screen.getByRole('textbox', { name: 'Custom accent hex' })
    fireEvent.change(hex, { target: { value: '#12' } })
    expect(root.style.getPropertyValue('--accent')).toBe('#3fbf7f')

    fireEvent.change(hex, { target: { value: '#FF8800' } })
    expect(root.style.getPropertyValue('--accent')).toBe('#ff8800')
    expect(savedAppearance()).toMatchObject({ accent: '#ff8800' })
  })

  it('remembers Solid or Transparent and asks the window to match', async () => {
    const setWindowMaterial = vi.fn()
    Object.assign(window, { maru: { platform: 'darwin', setWindowMaterial } })
    await renderSettings()

    fireEvent.click(screen.getByRole('radio', { name: 'Transparent' }))
    expect(root.dataset['material']).toBe('transparent')
    expect(savedAppearance()).toMatchObject({ material: 'transparent' })
    expect(setWindowMaterial).toHaveBeenCalledWith('transparent', root.dataset['theme'])

    fireEvent.click(screen.getByRole('radio', { name: 'Solid' }))
    expect(root.dataset['material']).toBe('solid')
    expect(setWindowMaterial).toHaveBeenCalledWith('solid', root.dataset['theme'])
  })

  it('keeps a saved accent that is not one of the eight swatches', async () => {
    appearanceStore.set({ theme: 'dark', accent: '#112233', material: 'solid' })
    await renderSettings()

    expect(screen.getByRole('radio', { name: 'White' })).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'Pink' })).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'Blue' }).getAttribute('aria-checked')).toBe('false')
    expect(root.style.getPropertyValue('--accent')).toBe('#112233')
  })

  const openPermissions = async (name = /^Default permissions:/) => {
    fireEvent.keyDown(screen.getByRole('button', { name }), { key: 'Enter' })
    await act(async () => undefined)
  }

  it('shows the default permission as one compact menu with the composer’s items', async () => {
    await renderSettings()

    expect(screen.queryByRole('radiogroup', { name: 'Permissions' })).toBeNull()
    expect(
      screen.getByRole('button', { name: 'Default permissions: Default permissions' }),
    ).toBeTruthy()
    await openPermissions()
    const items = screen.getAllByRole('menuitemradio')
    expect(items.map((item) => item.querySelector('.menu-item-title')?.textContent)).toEqual([
      'Default',
      'Read only',
      'Ask first',
      'Auto review',
      'Full access',
    ])
    expect(items[0]?.getAttribute('aria-checked')).toBe('true')
    expect(items[1]?.textContent).toContain('Cannot change files or run commands.')
  })

  it('saves a default permission for new chats', async () => {
    await renderSettings()

    await openPermissions()
    fireEvent.click(screen.getByRole('menuitemradio', { name: /^Ask first/ }))
    await act(async () => undefined)
    expect(chatDefaultsStore.get().permissionMode).toBe('guarded')
    expect(screen.getByRole('button', { name: 'Default permissions: Ask first' })).toBeTruthy()
  })

  it('asks before making full access the default', async () => {
    await renderSettings()

    await openPermissions()
    fireEvent.click(screen.getByRole('menuitemradio', { name: /^Full access/ }))
    expect(chatDefaultsStore.get().permissionMode).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Allow full access' }))
    expect(chatDefaultsStore.get().permissionMode).toBe('full')
    const pill = screen.getByRole('button', { name: 'Default permissions: Full access' })
    expect(pill.dataset['tone']).toBe('warning')
  })

  it('keeps the previous default when full access is canceled', async () => {
    await renderSettings()

    await openPermissions()
    fireEvent.click(screen.getByRole('menuitemradio', { name: /^Ask first/ }))
    await act(async () => undefined)
    await openPermissions()
    fireEvent.click(screen.getByRole('menuitemradio', { name: /^Full access/ }))
    const dialog = screen.getByRole('alertdialog', { name: /full access for new chats/ })
    expect(dialog.textContent).toContain('run any command on the Gateway host')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(chatDefaultsStore.get().permissionMode).toBe('guarded')
    expect(screen.getByRole('button', { name: 'Default permissions: Ask first' })).toBeTruthy()
  })

  it('lists Workspaces among the sections and explains it needs the desktop app', async () => {
    await renderSettings('workspaces')

    expect(screen.getByRole('tab', { name: 'Workspaces', selected: true })).toBeTruthy()
    expect(screen.getByText('Workspaces need the desktop app.')).toBeTruthy()
  })

  it('lists Setup check among the sections', async () => {
    await renderSettings('setup')

    expect(screen.getByRole('tab', { name: 'Setup check', selected: true })).toBeTruthy()
    expect(await screen.findByText('Setup check needs the desktop app.')).toBeTruthy()
  })

  it('shows model accounts as shared across all bots', async () => {
    await renderSettings('account')

    expect(screen.getByRole('tab', { name: 'Account', selected: true })).toBeTruthy()
    const panel = screen.getByRole('tabpanel')
    expect(within(panel).getByText(/Shared across all bots/)).toBeTruthy()
  })
})
