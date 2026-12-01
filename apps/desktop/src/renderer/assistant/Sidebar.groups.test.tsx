// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Agent, AssistantApi, AssistantIndex } from '../../shared/assistant'
import { NOTIFICATION_DEFAULTS } from '../../shared/notifications'
import { AssistantContext } from './context'
import { resetAgentOrderCache } from './agentOrder'
import { loadBotGroups, resetBotGroupsCache, seedBotGroups } from './groups'
import { seedGroup } from './groupFixture.test-util'
import { notificationSettingsStore } from './notificationPrefs'
import { SIDEBAR_WIDTH } from './panelWidths'
import { resetHiddenAgentsCache } from './hiddenAgents'
import { resetPinnedAgentsCache } from './pinnedAgents'
import { Sidebar } from './Sidebar'
import { createAssistantStore } from './store'
import { resetToasts } from './toasts'
import { ToastHost } from './ToastHost'
import { SERVER_TEAM } from '../../shared/teams'
import { UiProvider } from './ui'

const agent = (id: string): Agent => ({
  id,
  name: id,
  emoji: null,
  title: null,
  isDefault: id === 'chief',
  status: 'idle',
  unread: 0,
  activity: null,
})

function makeIndex(agentIds: readonly string[]): AssistantIndex {
  return {
    server: { kind: 'connected' },
    agents: agentIds.map(agent),
    sessions: agentIds.map((id) => ({
      key: `agent:${id}:main`,
      agentId: id,
      title: 'Main',
      preview: '',
      updatedAt: 1,
      unread: false,
      unreadCount: 0,
      readThrough: null,
      running: false,
      briefing: false,
    })),
    routines: [],
  }
}

function stubApi(index: AssistantIndex, overrides: Partial<AssistantApi> = {}): AssistantApi {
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
    openRoutineSession: vi.fn(async () => ({ ok: false as const, error: 'none' })),
    deleteAgent: vi.fn(async () => ({ ok: true as const })),
    subscribe: vi.fn(() => () => undefined),
    ...overrides,
  } satisfies AssistantApi
}

async function renderSidebar(
  index: AssistantIndex,
  overrides: Partial<AssistantApi> = {},
  options: { collapsed?: boolean } = {},
) {
  const api = stubApi(index, overrides)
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
        workers: null,
        workspaceLayout: null,
      }}
    >
      <UiProvider container={document.body}>
        <Sidebar
          collapsed={options.collapsed ?? false}
          onToggleCollapsed={() => {}}
          onNewBot={() => {}}
          onOpenSettings={() => {}}
          width={272}
          widthMin={SIDEBAR_WIDTH.min}
          widthMax={SIDEBAR_WIDTH.max}
          onWidthChange={() => {}}
          onWidthReset={() => {}}
          onCollapseToRail={() => {}}
          onResizeDragChange={() => {}}
        />
        <ToastHost />
      </UiProvider>
    </AssistantContext.Provider>,
  )
  return { api, store }
}

function seedDesk() {
  seedGroup({ name: 'Desk', coordinatorId: 'chief', memberIds: ['research'] })
}

describe('Sidebar groups', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetBotGroupsCache()
    resetPinnedAgentsCache()
    resetHiddenAgentsCache()
    resetAgentOrderCache()
    resetToasts()
  })

  afterEach(() => {
    cleanup()
    window.localStorage.clear()
    resetBotGroupsCache()
    resetAgentOrderCache()
    resetToasts()
  })

  it('keeps New team clickable with one bot and explains why Create is off', async () => {
    await renderSidebar(makeIndex(['chief']))
    const button = screen.getByRole('button', { name: 'New team' })
    expect(button.hasAttribute('disabled')).toBe(false)
    fireEvent.click(button)
    const dialog = screen.getByRole('dialog', { name: 'New team' })
    expect(within(dialog).getByText(/needs at least 2 bots/)).toBeTruthy()
    expect(
      within(dialog).getByRole('button', { name: 'Create team' }).hasAttribute('disabled'),
    ).toBe(true)
  })

  it('renames and deletes a team through the row menu on the server', async () => {
    const updateTeam = vi.fn(async () => ({ ok: true as const }))
    const deleteTeam = vi.fn(async () => ({ ok: true as const }))
    const index: AssistantIndex = {
      ...makeIndex(['chief', 'research']),
      serverTeams: [
        {
          id: 'desk',
          name: 'Desk',
          coordinatorId: 'chief',
          memberIds: ['chief', 'research'],
          sessionKey: 'agent:chief:group-desk',
          createdAt: 1,
          updatedAt: 1,
          backend: SERVER_TEAM,
        },
      ],
    }
    await renderSidebar(index, { updateTeam, deleteTeam })
    const row = await screen.findByRole('button', { name: 'Desk, 2 bots' })

    fireEvent.contextMenu(row)
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit team' }))
    const edit = screen.getByRole('dialog', { name: 'Edit team' })
    fireEvent.change(within(edit).getByDisplayValue('Desk'), { target: { value: 'Front desk' } })
    fireEvent.click(within(edit).getByRole('button', { name: 'Save' }))
    await vi.waitFor(() =>
      expect(updateTeam).toHaveBeenCalledWith({
        id: 'desk',
        name: 'Front desk',
        coordinatorId: 'chief',
        memberIds: ['chief', 'research'],
      }),
    )

    fireEvent.contextMenu(screen.getByRole('button', { name: 'Desk, 2 bots' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete team' }))
    const confirm = screen.getByRole('dialog', { name: 'Delete Desk?' })
    fireEvent.click(within(confirm).getByRole('button', { name: 'Delete team' }))
    await vi.waitFor(() => expect(deleteTeam).toHaveBeenCalledWith('desk'))
  })

  it('mutes and unmutes a group from its row menu', async () => {
    await notificationSettingsStore.save(NOTIFICATION_DEFAULTS)
    seedDesk()
    await renderSidebar(makeIndex(['chief', 'research']))
    const row = await screen.findByRole('button', { name: 'Desk, 2 bots' })

    fireEvent.contextMenu(row)
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Mute notifications' }))
    await vi.waitFor(() =>
      expect(notificationSettingsStore.get().mutedGroups).toEqual(['agent:chief:group-desk']),
    )
    expect(notificationSettingsStore.get().mutedAgents).toEqual([])

    fireEvent.contextMenu(screen.getByRole('button', { name: 'Desk, 2 bots' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Unmute notifications' }))
    await vi.waitFor(() => expect(notificationSettingsStore.get().mutedGroups).toEqual([]))
  })

  it('fills dialog content width for New team and Edit team name inputs while settings inputs keep --url-input-width', async () => {
    const readCss = (name: string) =>
      readFileSync(fileURLToPath(new URL(name, import.meta.url)), 'utf8')
    const style = document.createElement('style')
    style.textContent = `${readCss('./tokens.css')}\n${readCss('./panel.css')}`
    document.head.append(style)
    const settingsInput = document.createElement('input')
    settingsInput.className = 'text-input'
    document.body.append(settingsInput)
    try {
      seedDesk()
      await renderSidebar(makeIndex(['chief', 'research']))
      fireEvent.click(screen.getByRole('button', { name: 'New team' }))
      const createDialog = screen.getByRole('dialog', { name: 'New team' })
      const createInput = within(createDialog).getByPlaceholderText('Research desk')
      const createField = createInput.closest('.group-field')
      if (!(createField instanceof HTMLElement)) throw new Error('missing group-field')
      const createFieldStyle = getComputedStyle(createField)
      expect(createFieldStyle.display).toBe('flex')
      expect(createFieldStyle.flexDirection).toBe('column')

      const createInputStyle = getComputedStyle(createInput)
      expect(createInputStyle.width).toBe('100%')
      expect(createInputStyle.boxSizing).toBe('border-box')
      expect(createInputStyle.minWidth).toBe('0px')

      fireEvent.click(within(createDialog).getByRole('button', { name: 'Cancel' }))
      fireEvent.contextMenu(await screen.findByRole('button', { name: 'Desk, 2 bots' }))
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit team' }))
      const editDialog = screen.getByRole('dialog', { name: 'Edit team' })
      const editInput = within(editDialog).getByDisplayValue('Desk')
      const editInputStyle = getComputedStyle(editInput)
      expect(editInputStyle.width).toBe('100%')
      expect(editInputStyle.boxSizing).toBe('border-box')
      expect(editInputStyle.minWidth).toBe('0px')

      expect(getComputedStyle(settingsInput).width).toBe('260px')
    } finally {
      settingsInput.remove()
      style.remove()
    }
  })

  it('draws one representative avatar with a +N badge for rail teams and keeps stacked avatars when expanded', async () => {
    seedBotGroups([
      {
        id: 'launch-crew',
        name: 'Launch crew',
        coordinatorId: 'chief',
        memberIds: ['chief', 'research', 'writing', 'study'],
        sessionKey: 'agent:chief:group-launch-crew',
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'solo',
        name: 'Solo',
        coordinatorId: 'chief',
        memberIds: ['chief'],
        sessionKey: 'agent:chief:group-solo',
        createdAt: 2,
        updatedAt: 2,
      },
    ])

    await renderSidebar(
      makeIndex(['chief', 'research', 'writing', 'study']),
      {},
      { collapsed: true },
    )
    const launch = screen.getByRole('button', { name: 'Launch crew, 4 bots' })
    expect(launch.querySelectorAll('.avatar')).toHaveLength(1)
    expect(launch.querySelector('.group-stack')).toBeNull()
    expect(launch.querySelector('.group-rail-badge')?.textContent).toBe('+3')
    expect(launch.getAttribute('draggable')).toBeNull()

    const solo = screen.getByRole('button', { name: 'Solo, 1 bot' })
    expect(solo.querySelectorAll('.avatar')).toHaveLength(1)
    expect(solo.querySelector('.group-rail-badge')).toBeNull()

    cleanup()
    await renderSidebar(
      makeIndex(['chief', 'research', 'writing', 'study']),
      {},
      { collapsed: false },
    )
    const expandedLaunch = screen.getByRole('button', { name: 'Launch crew, 4 bots' })
    expect(expandedLaunch.querySelector('.group-stack')).not.toBeNull()
    expect(expandedLaunch.querySelectorAll('.avatar')).toHaveLength(4)
    expect(expandedLaunch.querySelector('.group-rail-badge')).toBeNull()
    expect(expandedLaunch.getAttribute('draggable')).toBeNull()

    const expandedSolo = screen.getByRole('button', { name: 'Solo, 1 bot' })
    fireEvent.dragStart(expandedSolo)
    fireEvent.dragOver(expandedLaunch)
    fireEvent.drop(expandedLaunch)
    fireEvent.dragEnd(expandedSolo)
    expect(loadBotGroups().map((group) => group.id)).toEqual(['launch-crew', 'solo'])
  })
})
