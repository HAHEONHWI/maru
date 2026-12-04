// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Agent, AssistantApi, AssistantIndex } from '../../shared/assistant'
import { NO_OVERRIDES, type ControlsView } from '../../shared/session-settings'
import { ConnectAppsDialog } from './ConnectApps'
import { AssistantContext } from './context'
import { EditBotDialog } from './EditBotDialog'
import { createFakeConnectors } from './fakeConnectors'
import { NewBotDialog } from './NewBotDialog'
import { SettingsModal } from './SettingsModal'
import { createAssistantStore } from './store'
import { Hint, IconButton, UiProvider } from './ui'

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
)

afterEach(() => {
  vi.useRealTimers()
  cleanup()
  vi.restoreAllMocks()
})

const VIEW: ControlsView = {
  models: [
    {
      ref: 'acme/model-a',
      name: 'Model A',
      unavailable: null,
      thinkingLevels: [],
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

const CHIEF: Agent = {
  id: 'chief',
  name: 'Chief',
  emoji: null,
  title: 'Coordinator',
  isDefault: true,
  status: 'idle',
  unread: 0,
  activity: null,
}

const INDEX: AssistantIndex = {
  server: { kind: 'connected' },
  agents: [CHIEF],
  sessions: [],
  routines: [],
}

function stubApi(): AssistantApi {
  return {
    snapshot: vi.fn(async () => ({ index: INDEX, runs: [], subagents: [] })),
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
    openRoutineSession: vi.fn(async () => ({ ok: false as const, error: 'none' })),
    controls: vi.fn(async () => VIEW),
    patchSession: vi.fn(async () => ({ ok: true as const, view: VIEW })),
    subscribe: vi.fn(() => () => undefined),
  }
}

describe('Hint', () => {
  it('does not open on programmatic focus, opens on hover after delay, and opens on Tab focus', async () => {
    vi.useFakeTimers()
    render(
      <UiProvider container={document.body}>
        <IconButton label="Close" icon="close" />
      </UiProvider>,
    )
    const button = screen.getByRole('button', { name: 'Close' })

    act(() => {
      button.focus()
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    expect(document.activeElement).toBe(button)
    expect(screen.queryByRole('tooltip')).toBeNull()

    act(() => {
      button.blur()
    })

    fireEvent.pointerMove(button)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400)
    })
    expect(screen.queryByRole('tooltip')).toBeNull()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(150)
    })
    expect(screen.getByRole('tooltip', { name: 'Close' })).toBeTruthy()

    fireEvent.pointerLeave(button)
    fireEvent.pointerMove(document.body, { clientX: 500, clientY: 500 })
    expect(screen.queryByRole('tooltip')).toBeNull()

    fireEvent.keyDown(document, { key: 'Tab' })
    act(() => {
      button.focus()
    })
    expect(screen.getByRole('tooltip', { name: 'Close' })).toBeTruthy()

    act(() => {
      button.blur()
    })
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('does not open on focus following a mouse click or Enter key', async () => {
    vi.useFakeTimers()
    render(
      <UiProvider container={document.body}>
        <button type="button">Trigger</button>
        <IconButton label="Close" icon="close" />
      </UiProvider>,
    )
    const trigger = screen.getByRole('button', { name: 'Trigger' })
    const close = screen.getByRole('button', { name: 'Close' })

    fireEvent.pointerDown(trigger)
    fireEvent.pointerUp(trigger)
    fireEvent.click(trigger)
    act(() => {
      close.focus()
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    expect(document.activeElement).toBe(close)
    expect(screen.queryByRole('tooltip')).toBeNull()

    act(() => {
      close.blur()
    })

    fireEvent.keyDown(trigger, { key: 'Enter' })
    act(() => {
      close.focus()
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('keeps rail extension zero delay on hover and keyboard focus without opening on programmatic focus', async () => {
    vi.useFakeTimers()
    render(
      <UiProvider container={document.body}>
        <Hint
          label="Chief · Reading notes"
          side="right"
          railExtension={{ selectedColor: '#38bdf8' }}
        >
          <button type="button">Chief</button>
        </Hint>
      </UiProvider>,
    )
    const button = screen.getByRole('button', { name: 'Chief' })

    act(() => {
      button.focus()
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100)
    })
    expect(screen.queryByRole('tooltip')).toBeNull()

    act(() => {
      button.blur()
    })

    fireEvent.pointerMove(button)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1)
    })
    const hovered = screen.getByRole('tooltip', { name: 'Chief · Reading notes' })
    expect(hovered.closest('[data-rail-extension]')).not.toBeNull()

    fireEvent.pointerLeave(button)
    expect(screen.queryByRole('tooltip')).toBeNull()

    fireEvent.keyDown(document, { key: 'Tab' })
    act(() => {
      button.focus()
    })
    expect(screen.getByRole('tooltip', { name: 'Chief · Reading notes' })).toBeTruthy()
  })
})

describe('Dialogs keep initial focus without showing a tooltip on open', () => {
  it('Connect apps keeps Close focused with no tooltip visible on open', async () => {
    vi.useFakeTimers()
    render(
      <UiProvider container={document.body}>
        <ConnectAppsDialog api={createFakeConnectors()} open onOpenChange={() => undefined} />
      </UiProvider>,
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    const close = screen.getByRole('button', { name: 'Close' })
    expect(document.activeElement).toBe(close)
    expect(screen.queryByRole('tooltip')).toBeNull()

    fireEvent.pointerMove(close)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(550)
    })
    expect(screen.getByRole('tooltip', { name: 'Close' })).toBeTruthy()

    fireEvent.pointerLeave(close)
    fireEvent.pointerMove(document.body, { clientX: 500, clientY: 500 })
    expect(screen.queryByRole('tooltip')).toBeNull()

    act(() => {
      close.blur()
    })
    fireEvent.keyDown(document, { key: 'Tab' })
    act(() => {
      close.focus()
    })
    expect(screen.getByRole('tooltip', { name: 'Close' })).toBeTruthy()
  })

  it('Settings opens with no tooltip visible and does not show one on programmatic Close focus', async () => {
    vi.useFakeTimers()
    const store = createAssistantStore(stubApi())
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
        <UiProvider container={document.body}>
          <SettingsModal
            section="general"
            connection={null}
            onSectionChange={() => undefined}
            onClose={() => undefined}
          />
        </UiProvider>
      </AssistantContext.Provider>,
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    expect(screen.queryByRole('tooltip')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('dialog'))

    const close = screen.getByRole('button', { name: 'Close settings' })
    act(() => {
      close.focus()
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    expect(document.activeElement).toBe(close)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('New bot and Edit bot forms open with no tooltip visible', async () => {
    vi.useFakeTimers()
    const store = createAssistantStore(stubApi())
    store.start()
    const ctx = {
      store,
      platform: 'darwin' as const,
      versions: null,
      hasApprovals: false,
      connection: null,
      memory: null,
      workers: null,
      workspaceLayout: null,
    }

    render(
      <AssistantContext.Provider value={ctx}>
        <UiProvider container={document.body}>
          <NewBotDialog onClose={() => undefined} />
        </UiProvider>
      </AssistantContext.Provider>,
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    expect(screen.queryByRole('tooltip')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Name' }))

    cleanup()

    render(
      <AssistantContext.Provider value={ctx}>
        <UiProvider container={document.body}>
          <EditBotDialog agent={CHIEF} onClose={() => undefined} />
        </UiProvider>
      </AssistantContext.Provider>,
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600)
    })
    expect(screen.queryByRole('tooltip')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Display name' }))
  })
})
