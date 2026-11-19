// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Agent, AssistantApi, AssistantIndex } from '../../shared/assistant'
import type { CreateGroupSessionResult } from '../../shared/groups'
import { NOTIFICATION_DEFAULTS } from '../../shared/notifications'
import { AssistantContext } from './context'
import { resetAgentOrderCache } from './agentOrder'
import { loadBotGroups, resetBotGroupsCache, saveBotGroups } from './groups'
import { notificationSettingsStore } from './notificationPrefs'
import { SIDEBAR_WIDTH } from './panelWidths'
import { resetHiddenAgentsCache } from './hiddenAgents'
import { resetPinnedAgentsCache } from './pinnedAgents'
import { Sidebar } from './Sidebar'
import { createAssistantStore } from './store'
import { listToasts, resetToasts } from './toasts'
import { ToastHost } from './ToastHost'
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

function makeIndex(agentIds: readonly string[], connected = true): AssistantIndex {
  return {
    connection: connected
      ? {
          kind: 'connected',
          serverVersion: 'test',
          scopes: ['operator.read', 'operator.write'],
          methods: ['chat.send', 'sessions.create', 'sessions.delete', 'sessions.patch'],
        }
      : { kind: 'connecting' },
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
    createGroupSession: vi.fn(async (input) => ({
      ok: true as const,
      sessionKey: input.sessionKey,
    })),
    deleteGroupSession: vi.fn(async () => ({ ok: true as const })),
    setSessionLabel: vi.fn(async () => ({ ok: true as const })),
    agentToAgentPolicy: vi.fn(async () => ({
      ok: true as const,
      policy: { enabled: true, allow: null, canPatch: false },
    })),
    enableAgentToAgent: vi.fn(async () => ({ ok: true as const })),
    requestScopeUpgrade: vi.fn(async () => undefined),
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
        modelAccounts: null,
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

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function fillNewGroup(name: string, member: string) {
  fireEvent.click(screen.getByRole('button', { name: 'New team' }))
  const dialog = screen.getByRole('dialog', { name: 'New team' })
  fireEvent.change(within(dialog).getByPlaceholderText('Research desk'), {
    target: { value: name },
  })
  fireEvent.click(within(dialog).getByRole('checkbox', { name: new RegExp(member) }))
  return dialog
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

  it('creates a group optimistically: dialog closes, row is dimmed until the Gateway answers', async () => {
    const gate = deferred<CreateGroupSessionResult>()
    const { api, store } = await renderSidebar(makeIndex(['chief', 'research', 'writing']), {
      createGroupSession: vi.fn(() => gate.promise),
    })
    const dialog = fillNewGroup('Research desk', 'research')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create team' }))

    const row = await screen.findByRole('button', { name: 'Research desk, 2 bots' })
    expect(screen.queryByRole('dialog', { name: 'New team' })).toBeNull()
    expect(row.getAttribute('data-pending')).toBe('true')
    expect(store.getState().view).toMatchObject({ kind: 'group', groupId: 'research-desk' })
    expect(api.createGroupSession).toHaveBeenCalledWith({
      sessionKey: 'agent:chief:group-research-desk',
      agentId: 'chief',
      label: 'Research desk',
    })

    await act(async () => {
      gate.resolve({ ok: true, sessionKey: 'agent:chief:group-research-desk' })
      await gate.promise
    })
    expect(row.getAttribute('data-pending')).toBeNull()
    expect(loadBotGroups().map((group) => group.memberIds)).toEqual([['chief', 'research']])
  })

  it('rolls back a failed create, returns to the coordinator, and Retry recreates it', async () => {
    const createGroupSession = vi
      .fn<AssistantApi['createGroupSession']>()
      .mockResolvedValueOnce({ ok: false, error: 'missing scope: operator.write' })
      .mockImplementation(async (input) => ({ ok: true, sessionKey: input.sessionKey }))
    const { store } = await renderSidebar(makeIndex(['chief', 'research']), {
      createGroupSession,
    })
    const dialog = fillNewGroup('Desk', 'research')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create team' }))

    await vi.waitFor(() => expect(listToasts()).toHaveLength(1))
    expect(listToasts()[0]?.message).toBe(
      "Couldn't create team Desk: missing scope: operator.write",
    )
    expect(screen.queryByRole('button', { name: 'Desk, 2 bots' })).toBeNull()
    expect(loadBotGroups()).toEqual([])
    expect(store.getState().view).toMatchObject({ kind: 'agent', agentId: 'chief' })

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    const row = await screen.findByRole('button', { name: 'Desk, 2 bots' })
    await vi.waitFor(() => expect(row.getAttribute('data-pending')).toBeNull())
    expect(createGroupSession).toHaveBeenCalledTimes(2)
    expect(loadBotGroups()).toHaveLength(1)
  })

  it('still creates when the agent-to-agent policy cannot be read', async () => {
    const { api } = await renderSidebar(makeIndex(['chief', 'research']), {
      agentToAgentPolicy: vi.fn(async () => ({
        ok: false as const,
        error: 'Reading Gateway config needs operator.read.',
      })),
    })
    const dialog = fillNewGroup('Desk', 'research')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create team' }))
    await screen.findByRole('button', { name: 'Desk, 2 bots' })
    expect(api.createGroupSession).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Agent-to-agent messaging is off')).toBeNull()
  })

  it('stops at the notice when agent-to-agent is explicitly off', async () => {
    const { api } = await renderSidebar(makeIndex(['chief', 'research']), {
      agentToAgentPolicy: vi.fn(async () => ({
        ok: true as const,
        policy: { enabled: false, allow: null, canPatch: false },
      })),
    })
    const dialog = fillNewGroup('Desk', 'research')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create team' }))
    await screen.findByText('Agent-to-agent messaging is off')
    expect(api.createGroupSession).not.toHaveBeenCalled()
    expect(loadBotGroups()).toEqual([])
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

  it('renames and deletes a team through the row menu', async () => {
    const { api } = await renderSidebar(makeIndex(['chief', 'research']))
    const dialog = fillNewGroup('Desk', 'research')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create team' }))
    const row = await screen.findByRole('button', { name: 'Desk, 2 bots' })
    await vi.waitFor(() => expect(row.getAttribute('data-pending')).toBeNull())

    fireEvent.contextMenu(row)
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit team' }))
    const edit = screen.getByRole('dialog', { name: 'Edit team' })
    fireEvent.change(within(edit).getByDisplayValue('Desk'), { target: { value: 'Front desk' } })
    fireEvent.click(within(edit).getByRole('button', { name: 'Save' }))
    await screen.findByRole('button', { name: 'Front desk, 2 bots' })
    expect(api.setSessionLabel).toHaveBeenCalledWith('agent:chief:group-desk', 'Front desk')

    fireEvent.contextMenu(screen.getByRole('button', { name: 'Front desk, 2 bots' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete team' }))
    const confirm = screen.getByRole('dialog', { name: 'Delete Front desk?' })
    fireEvent.click(within(confirm).getByRole('button', { name: 'Delete team' }))
    expect(screen.queryByRole('button', { name: 'Front desk, 2 bots' })).toBeNull()
    await vi.waitFor(() =>
      expect(api.deleteGroupSession).toHaveBeenCalledWith('agent:chief:group-desk'),
    )
    expect(loadBotGroups()).toEqual([])
  })

  it('mutes and unmutes a group from its row menu', async () => {
    await notificationSettingsStore.save(NOTIFICATION_DEFAULTS)
    await renderSidebar(makeIndex(['chief', 'research']))
    const dialog = fillNewGroup('Desk', 'research')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create team' }))
    const row = await screen.findByRole('button', { name: 'Desk, 2 bots' })
    await vi.waitFor(() => expect(row.getAttribute('data-pending')).toBeNull())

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

      fireEvent.change(createInput, { target: { value: 'Research desk' } })
      fireEvent.click(within(createDialog).getByRole('checkbox', { name: /research/ }))
      fireEvent.click(within(createDialog).getByRole('button', { name: 'Create team' }))
      const row = await screen.findByRole('button', { name: 'Research desk, 2 bots' })
      await vi.waitFor(() => expect(row.getAttribute('data-pending')).toBeNull())

      fireEvent.contextMenu(row)
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit team' }))
      const editDialog = screen.getByRole('dialog', { name: 'Edit team' })
      const editInput = within(editDialog).getByDisplayValue('Research desk')
      const editInputStyle = getComputedStyle(editInput)
      expect(editInputStyle.width).toBe('100%')
      expect(editInputStyle.boxSizing).toBe('border-box')
      expect(editInputStyle.minWidth).toBe('0px')

      expect(getComputedStyle(settingsInput).width).toBe('var(--url-input-width)')
    } finally {
      settingsInput.remove()
      style.remove()
    }
  })

  it('draws one representative avatar with a +N badge for rail teams and keeps stacked avatars when expanded', async () => {
    saveBotGroups([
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
