// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Agent, AssistantApi, AssistantIndex } from '../../shared/assistant'
import type { UpdaterSnapshot } from '../../shared/updater'
import { resetAgentOrderCache } from './agentOrder'
import { AssistantContext } from './context'
import { resetHiddenAgentsCache } from './hiddenAgents'
import { SIDEBAR_WIDTH } from './panelWidths'
import { resetPinnedAgentsCache } from './pinnedAgents'
import { Sidebar } from './Sidebar'
import { createAssistantStore } from './store'
import { UiProvider } from './ui'

const agent = (id: string, extra: Partial<Agent> = {}): Agent => ({
  id,
  name: id,
  emoji: null,
  title: null,
  isDefault: id === 'chief',
  status: 'idle',
  unread: 0,
  activity: null,
  ...extra,
})

const index: AssistantIndex = {
  server: { kind: 'connected' },
  agents: [agent('chief', { name: 'Chief' })],
  sessions: [
    {
      key: 'agent:chief:main',
      agentId: 'chief',
      title: 'Main',
      preview: 'Hello',
      updatedAt: 1,
      unread: false,
      unreadCount: 0,
      readThrough: null,
      running: false,
      briefing: false,
    },
  ],
  routines: [],
}

function api(): AssistantApi {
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
    subscribe: vi.fn(() => () => undefined),
  } satisfies AssistantApi
}

async function renderSidebar(collapsed: boolean) {
  const store = createAssistantStore(api())
  store.start()
  await vi.waitFor(() => expect(store.getState().view?.session?.key).toBe('agent:chief:main'))
  const onOpenSettings = vi.fn()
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
        <Sidebar
          collapsed={collapsed}
          onToggleCollapsed={() => undefined}
          onNewBot={() => undefined}
          onOpenSettings={onOpenSettings}
          width={272}
          widthMin={SIDEBAR_WIDTH.min}
          widthMax={SIDEBAR_WIDTH.max}
          onWidthChange={() => undefined}
          onWidthReset={() => undefined}
          onCollapseToRail={() => undefined}
          onResizeDragChange={() => undefined}
        />
      </UiProvider>
    </AssistantContext.Provider>,
  )
  return { onOpenSettings }
}

describe('sidebar footer', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetPinnedAgentsCache()
    resetHiddenAgentsCache()
    resetAgentOrderCache()
  })

  afterEach(() => {
    cleanup()
    delete (window as { maru?: unknown }).maru
    window.localStorage.clear()
    resetPinnedAgentsCache()
    resetHiddenAgentsCache()
    resetAgentOrderCache()
  })

  it('puts a Connect apps icon on the profile row and keeps account actions on that row', async () => {
    const { onOpenSettings } = await renderSidebar(false)
    const connect = screen.getByRole('button', { name: 'Connect apps' })
    expect(connect.closest('.user-chip-row')).not.toBeNull()
    expect(connect.closest('.connect-apps-launch')).toBeNull()
    expect(connect.textContent).toBe('')
    expect(screen.queryByText('Connect apps')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Update' })).toBeNull()

    const account = screen.getByRole('button', { name: 'Account menu' })
    expect(account.textContent).toBe('YYou')
    expect(account.querySelector('.icon')).toBeNull()
    await act(async () => {
      fireEvent.pointerDown(account, { button: 0, ctrlKey: false, pointerType: 'mouse' })
    })
    expect(await screen.findByRole('menuitem', { name: 'Connection' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Settings' })).toBeTruthy()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Usage' }))
    expect(onOpenSettings).toHaveBeenCalledWith('usage')
  })

  it('keeps a single Connect apps icon in the rail', async () => {
    await renderSidebar(true)
    const connect = screen.getAllByRole('button', { name: 'Connect apps' })
    expect(connect).toHaveLength(1)
    expect(connect[0]?.closest('.sidebar-rail-actions')).not.toBeNull()
    expect(connect[0]?.closest('.user-chip-row')).toBeNull()
  })

  it('puts the update button in the Connect apps slot and starts the update', async () => {
    const restart = vi.fn(async () => ({ ok: true as const }))
    const ready: UpdaterSnapshot = {
      status: { kind: 'ready', version: '0.2.0' },
      settings: { autoCheck: true, channel: 'stable' },
      currentVersion: '0.1.0',
      allowed: true,
      gate: { kind: 'hidden' },
      server: null,
    }
    ;(window as { maru?: unknown }).maru = {
      updater: {
        get: async () => ready,
        check: async () => ready,
        restartToUpdate: restart,
        onChange: () => () => undefined,
      },
    }
    await renderSidebar(false)
    const connect = screen.getByRole('button', { name: 'Connect apps' })
    const update = await screen.findByRole('button', { name: 'Update' })
    expect(update.closest('.user-chip-row')).toBe(connect.closest('.user-chip-row'))
    expect(connect.compareDocumentPosition(update) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0)
    fireEvent.click(update)
    await waitFor(() => expect(restart).toHaveBeenCalledOnce())
  })

  it('stacks the update button after Connect apps in the rail', async () => {
    const ready: UpdaterSnapshot = {
      status: { kind: 'ready', version: '0.2.0' },
      settings: { autoCheck: true, channel: 'stable' },
      currentVersion: '0.1.0',
      allowed: true,
      gate: { kind: 'hidden' },
      server: null,
    }
    ;(window as { maru?: unknown }).maru = {
      updater: {
        get: async () => ready,
        onChange: () => () => undefined,
      },
    }
    await renderSidebar(true)
    const connect = screen.getAllByRole('button', { name: 'Connect apps' })
    expect(connect).toHaveLength(1)
    const connectButton = connect[0]
    if (!connectButton) throw new Error('Connect apps is missing')
    const update = await screen.findByRole('button', { name: 'Update' })
    expect(update.closest('.sidebar-rail-actions')).toBe(
      connectButton.closest('.sidebar-rail-actions'),
    )
    expect(update.closest('.user-chip-row')).toBeNull()
    expect(
      connectButton.compareDocumentPosition(update) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0)
  })
})
