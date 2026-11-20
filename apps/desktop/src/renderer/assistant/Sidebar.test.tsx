// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Agent, AssistantApi, AssistantIndex } from '../../shared/assistant'
import { AssistantContext } from './context'
import { NOTIFICATION_DEFAULTS } from '../../shared/notifications'
import { AGENT_ORDER_KEY, loadAgentOrder, resetAgentOrderCache } from './agentOrder'
import { loadHiddenAgents, resetHiddenAgentsCache } from './hiddenAgents'
import { notificationSettingsStore } from './notificationPrefs'
import { SIDEBAR_WIDTH } from './panelWidths'
import {
  loadPinnedAgents,
  pinAgent,
  PINNED_AGENTS_KEY,
  resetPinnedAgentsCache,
  savePinnedAgents,
} from './pinnedAgents'
import { pinnedColumns, rosterLayout, SIDEBAR_RAIL_WIDTH } from './rosterLayout'
import { appearanceStore } from './settings'
import { Sidebar } from './Sidebar'
import { createAssistantStore } from './store'
import { UiProvider } from './ui'

const agent = (id: string, extra: Partial<Agent> = {}): Agent => ({
  id,
  name: id,
  emoji: null,
  title: `${id} title`,
  isDefault: id === 'chief',
  status: 'idle',
  unread: 0,
  activity: null,
  ...extra,
})

const index: AssistantIndex = {
  connection: { kind: 'connecting' },
  server: { kind: 'connected' },
  agents: [
    agent('chief', { name: 'Chief', status: 'working', activity: 'Reading notes' }),
    agent('research', { name: 'Research', status: 'thinking' }),
    agent('writing', { name: 'Writing' }),
  ],
  sessions: [
    {
      key: 'agent:chief:main',
      agentId: 'chief',
      title: 'Main',
      preview: 'Draft the weekly note.',
      updatedAt: 1,
      unread: false,
      unreadCount: 0,
      readThrough: null,
      running: true,
      briefing: false,
    },
    {
      key: 'agent:research:main',
      agentId: 'research',
      title: 'Main',
      preview: 'Found three sources on the topic.',
      updatedAt: 2,
      unread: false,
      unreadCount: 0,
      readThrough: null,
      running: false,
      briefing: false,
    },
    {
      key: 'agent:writing:main',
      agentId: 'writing',
      title: 'Main',
      preview: 'Outline ready for review.',
      updatedAt: 3,
      unread: false,
      unreadCount: 0,
      readThrough: null,
      running: false,
      briefing: false,
    },
  ],
  routines: [],
}

function stubApi(current: AssistantIndex = index): AssistantApi {
  return {
    snapshot: vi.fn(async () => ({ index: current, runs: [], subagents: [] })),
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
    subscribe: vi.fn(() => () => undefined),
  } satisfies AssistantApi
}

async function renderSidebar(
  options: {
    width?: number
    collapsed?: boolean
    onToggleCollapsed?: () => void
    onCollapseToRail?: () => void
    onWidthChange?: (width: number) => void
    index?: AssistantIndex
  } = {},
) {
  const {
    width = 272,
    collapsed = false,
    onToggleCollapsed = () => {},
    onCollapseToRail = () => {},
    onWidthChange = () => {},
  } = options
  const api = stubApi(options.index)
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
          collapsed={collapsed}
          onToggleCollapsed={onToggleCollapsed}
          onNewBot={() => {}}
          onOpenSettings={() => {}}
          width={width}
          widthMin={SIDEBAR_WIDTH.min}
          widthMax={SIDEBAR_WIDTH.max}
          onWidthChange={onWidthChange}
          onWidthReset={() => {}}
          onCollapseToRail={onCollapseToRail}
          onResizeDragChange={() => {}}
        />
      </UiProvider>
    </AssistantContext.Provider>,
  )
  return { api, store }
}

describe('rosterLayout helpers', () => {
  it('maps width and collapse into layout steps and columns', () => {
    expect(rosterLayout(272, false)).toBe('wide')
    expect(rosterLayout(240, false)).toBe('medium')
    expect(rosterLayout(272, true)).toBe('rail')
    expect(pinnedColumns(272, false)).toBe(3)
    expect(pinnedColumns(240, false)).toBe(2)
    expect(pinnedColumns(220, false)).toBe(1)
    expect(pinnedColumns(272, true)).toBe(1)
  })
})

describe('Sidebar roster', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetPinnedAgentsCache()
    resetHiddenAgentsCache()
    resetAgentOrderCache()
  })

  afterEach(() => {
    cleanup()
    window.localStorage.clear()
    resetPinnedAgentsCache()
    resetHiddenAgentsCache()
    resetAgentOrderCache()
  })

  it('badges each bot with the unread replies across its chats', async () => {
    const counted: AssistantIndex = {
      ...index,
      sessions: [
        ...index.sessions.map((row) =>
          row.agentId === 'research' ? { ...row, unread: true, unreadCount: 3 } : row,
        ),
        {
          key: 'agent:research:notes',
          agentId: 'research',
          title: 'Notes',
          preview: '',
          updatedAt: 4,
          unread: true,
          unreadCount: 2,
          readThrough: null,
          running: false,
          briefing: false,
        },
      ],
    }
    await renderSidebar({ index: counted })
    const research = screen.getByRole('button', { name: /Research/ })
    expect(research.getAttribute('aria-label')).toMatch(/, 5 unread$/)
    expect(within(research).getByText('5')).toBeTruthy()
  })

  it('lists bots without a Recent section and opens the main conversation', async () => {
    const { store } = await renderSidebar()
    expect(screen.queryByRole('region', { name: 'Recent chats' })).toBeNull()
    expect(screen.queryByText('Recent')).toBeNull()
    const research = screen.getByRole('button', { name: /Research/ })
    fireEvent.click(research)
    expect(store.getState().view).toMatchObject({
      agentId: 'research',
      session: { key: 'agent:research:main' },
    })
  })

  it('pins a bot into the grid from the context menu', async () => {
    await renderSidebar()
    const research = screen.getByRole('button', { name: /Research/ })
    fireEvent.contextMenu(research)
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Pin' }))
    expect(loadPinnedAgents()).toEqual(['research'])
    expect(screen.getByRole('group', { name: 'Pinned bots' })).toBeTruthy()
    const pinned = screen.getByRole('group', { name: 'Pinned bots' })
    expect(within(pinned).getByRole('button', { name: /Research/ })).toBeTruthy()
  })

  it('shows Delete bot disabled for the default bot', async () => {
    pinAgent('writing')
    await renderSidebar()
    fireEvent.contextMenu(screen.getByRole('button', { name: /Chief/ }))
    const item = await screen.findByRole('menuitem', { name: 'Delete bot' })
    expect(item.getAttribute('data-disabled')).not.toBeNull()
  })

  it('opens the delete confirm dialog for a non-default bot', async () => {
    savePinnedAgents([])
    await renderSidebar()
    fireEvent.contextMenu(screen.getByRole('button', { name: /Writing/ }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete bot' }))
    expect(await screen.findByRole('heading', { name: 'Delete Writing?' })).toBeTruthy()
    expect(screen.getByText(/from Maru Server/)).toBeTruthy()
  })

  it('allows Delete bot for a server bot with no Gateway connected', async () => {
    savePinnedAgents([])
    await renderSidebar()
    fireEvent.contextMenu(screen.getByRole('button', { name: /Writing/ }))
    const item = await screen.findByRole('menuitem', { name: 'Delete bot' })
    expect(item.getAttribute('data-disabled')).toBeNull()
    expect(item.getAttribute('title')).toBeNull()
  })

  it('disables Delete bot with the reason while Maru Server is not connected', async () => {
    savePinnedAgents([])
    await renderSidebar({
      index: {
        ...index,
        server: { kind: 'reconnecting', retryInMs: 1000, reason: 'socket closed' },
      },
    })
    fireEvent.contextMenu(screen.getByRole('button', { name: /Writing/ }))
    const item = await screen.findByRole('menuitem', { name: 'Delete bot' })
    expect(item.getAttribute('data-disabled')).not.toBeNull()
    expect(item.getAttribute('title')).toBe('Connect to Maru Server to delete a bot.')
  })

  it('wide layout shows last-message previews and no pinned status line', async () => {
    pinAgent('chief')
    await renderSidebar({ width: 272 })
    const sidebar = screen.getByRole('complementary', { name: 'Bot roster' })
    expect(sidebar.getAttribute('data-roster-layout')).toBe('wide')
    expect(screen.queryByText('Draft the weekly note.')).toBeNull()
    expect(screen.getByText('Found three sources on the topic.')).toBeTruthy()
    const pinned = screen.getByRole('group', { name: 'Pinned bots' })
    expect(pinned.querySelector('.agent-tile-title')).toBeNull()
    expect(within(pinned).queryByText('chief title')).toBeNull()
    expect(within(pinned).getByText('Chief').className).toContain('agent-tile-name')
  })

  it('medium layout keeps a shorter preview and still omits the pinned status line', async () => {
    pinAgent('chief')
    await renderSidebar({ width: 240 })
    const sidebar = screen.getByRole('complementary', { name: 'Bot roster' })
    expect(sidebar.getAttribute('data-roster-layout')).toBe('medium')
    expect(screen.queryByText('chief title')).toBeNull()
    expect(screen.getByText('Found three sources on the topic.')).toBeTruthy()
    const pinned = screen.getByRole('group', { name: 'Pinned bots' })
    expect(pinned.querySelector('.agent-tile-title')).toBeNull()
    expect(pinned.getAttribute('style')).toContain('--agent-grid-cols: 2')
  })

  it('hides the unread badge for a muted bot in the pin and in the list', async () => {
    await notificationSettingsStore.save({
      ...NOTIFICATION_DEFAULTS,
      mutedAgents: ['writing', 'study'],
    })
    pinAgent('writing')
    try {
      const counted: AssistantIndex = {
        ...index,
        agents: [...index.agents, agent('study', { name: 'Study' })],
        sessions: [
          ...index.sessions.map((row) =>
            row.agentId === 'writing' ? { ...row, unread: true, unreadCount: 2 } : row,
          ),
          {
            key: 'agent:research:notes',
            agentId: 'research',
            title: 'Notes',
            preview: '',
            updatedAt: 4,
            unread: true,
            unreadCount: 4,
            readThrough: null,
            running: false,
            briefing: false,
          },
          {
            key: 'agent:study:main',
            agentId: 'study',
            title: 'Main',
            preview: 'Chapter four',
            updatedAt: 5,
            unread: true,
            unreadCount: 3,
            readThrough: null,
            running: false,
            briefing: false,
          },
        ],
      }
      await renderSidebar({ index: counted, width: 272 })
      const pinned = screen.getByRole('group', { name: 'Pinned bots' })
      const writing = within(pinned).getByRole('button', { name: /Writing/ })
      const study = screen.getByRole('button', { name: /Study/ })
      const research = screen.getByRole('button', { name: /Research/ })
      expect(writing.querySelector('.count-badge')).toBeNull()
      expect(study.querySelector('.count-badge')).toBeNull()
      expect(
        writing.closest('.agent-tile, .bot-row')?.querySelector('.agent-tile-title'),
      ).toBeNull()
      expect(research.querySelector('.count-badge')?.textContent).toBe('4')
      expect(research.getAttribute('aria-label')).toMatch(/, 4 unread$/)
    } finally {
      await notificationSettingsStore.save(NOTIFICATION_DEFAULTS)
    }
  })

  it('medium layout uses one pinned column when narrow', async () => {
    pinAgent('chief')
    pinAgent('research')
    await renderSidebar({ width: 220 })
    const pinned = screen.getByRole('group', { name: 'Pinned bots' })
    expect(pinned.getAttribute('style')).toContain('--agent-grid-cols: 1')
  })

  it('gives pinned tiles with different name lengths the same column width', async () => {
    const readCss = (name: string) =>
      readFileSync(fileURLToPath(new URL(name, import.meta.url)), 'utf8')
    const style = document.createElement('style')
    style.textContent = `${readCss('./tokens.css')}\n${readCss('./panel.css')}`
    document.head.append(style)
    try {
      pinAgent('chief')
      pinAgent('research')
      await renderSidebar({
        width: 272,
        index: {
          ...index,
          agents: [
            agent('chief', { name: 'Chief of Staff' }),
            agent('research', { name: 'Bo' }),
            agent('writing', { name: 'Writing' }),
          ],
        },
      })
      const pinned = screen.getByRole('group', { name: 'Pinned bots' })
      const cells = [...pinned.querySelectorAll(':scope > .agent-grid-cell')]
      expect(cells).toHaveLength(2)
      const labels = cells.map((cell) => cell.querySelector('.agent-tile-name')?.textContent)
      expect(labels).toEqual(['Chief of Staff', 'Bo'])
      expect((labels[0] ?? '').length).not.toBe((labels[1] ?? '').length)

      const [first, second] = cells
      if (!first || !second) throw new Error('expected two pinned tiles')
      const firstStyle = getComputedStyle(first)
      const secondStyle = getComputedStyle(second)
      expect(firstStyle.width).toBe(secondStyle.width)
      expect(firstStyle.flexBasis).toBe(secondStyle.flexBasis)
      expect(firstStyle.maxWidth).toBe(secondStyle.maxWidth)
      expect(firstStyle.width).toBe('var(--agent-grid-track)')
      expect(firstStyle.flexBasis).toBe('var(--agent-grid-track)')
      expect(firstStyle.flexGrow).toBe('0')
      expect(firstStyle.flexShrink).toBe('0')
      expect(firstStyle.minWidth).toBe('0px')

      const track = getComputedStyle(pinned).getPropertyValue('--agent-grid-track')
      expect(track).toContain('var(--agent-grid-cols)')
      expect(track).not.toMatch(/Chief|Bo/)
      expect(getComputedStyle(pinned).justifyContent).toBe('center')
      expect(pinned.getAttribute('style')).toContain('--agent-grid-cols: 3')

      for (const cell of cells) {
        const tile = cell.querySelector('.agent-tile')
        const name = cell.querySelector('.agent-tile-name')
        if (!(tile instanceof HTMLElement) || !(name instanceof HTMLElement)) {
          throw new Error('pinned cell is missing its tile')
        }
        expect(getComputedStyle(tile).width).toBe('100%')
        expect(getComputedStyle(tile).maxWidth).toBe('100%')
        const nameStyle = getComputedStyle(name)
        expect(nameStyle.overflow).toBe('hidden')
        expect(nameStyle.textOverflow).toBe('ellipsis')
        expect(nameStyle.width).toBe('100%')
      }

      const writing = screen.getByRole('button', { name: /Writing/ })
      expect(writing.closest('.agent-grid-cell')).toBeNull()
    } finally {
      style.remove()
    }
  })

  it('centres a lone pinned bot via the agent-grid column var and keeps Teams sentence case', async () => {
    pinAgent('chief')
    await renderSidebar({ width: 272 })
    const pinned = screen.getByRole('group', { name: 'Pinned bots' })
    expect(pinned.className).toBe('agent-grid')
    expect(pinned.getAttribute('style')).toContain('--agent-grid-cols: 3')
    expect(within(pinned).getAllByRole('button')).toHaveLength(1)
    const groupsHeading = screen.getByText('Teams')
    expect(groupsHeading.className).toContain('groups-heading')
    expect(groupsHeading.textContent).toBe('Teams')
  })

  it('rail layout shows avatars only with name+action tooltips and bottom controls', async () => {
    pinAgent('chief')
    await renderSidebar({ collapsed: true, width: 272 })
    const sidebar = screen.getByRole('complementary', { name: 'Bot roster' })
    expect(sidebar.getAttribute('data-roster-layout')).toBe('rail')
    expect(screen.queryByText('Briefings')).toBeNull()
    expect(screen.queryByText('Found three sources on the topic.')).toBeNull()
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'New bot' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'New team' })).toBeTruthy()
    expect(screen.getByRole('separator', { name: '' })).toBeTruthy()

    const chief = screen.getByRole('button', { name: /Chief/ })
    expect(chief.className).toContain('bot-rail-item')
    expect(chief.getAttribute('aria-label')).toMatch(/Reading notes/)
    vi.useFakeTimers()
    fireEvent.pointerMove(chief)
    fireEvent.focus(chief)
    await vi.advanceTimersByTimeAsync(600)
    expect(screen.getByRole('tooltip', { name: /Chief · Reading notes/ })).toBeTruthy()
    vi.useRealTimers()
  })

  it('resize handle below the medium min snaps to the rail', async () => {
    const onCollapseToRail = vi.fn()
    const onWidthChange = vi.fn()
    await renderSidebar({ width: 180, onCollapseToRail, onWidthChange })
    const handle = screen.getByRole('separator', { name: 'Resize sidebar' })
    fireEvent.keyDown(handle, { key: 'ArrowLeft' })
    expect(onCollapseToRail).not.toHaveBeenCalled()
    expect(onWidthChange).toHaveBeenCalledWith(170)

    cleanup()
    await renderSidebar({ width: 160, onCollapseToRail })
    const minHandle = screen.getByRole('separator', { name: 'Resize sidebar' })
    fireEvent.keyDown(minHandle, { key: 'ArrowLeft' })
    expect(onCollapseToRail).toHaveBeenCalledTimes(1)
  })

  it('reopens from the rail when the edge is dragged past the min width', async () => {
    const onWidthChange = vi.fn()
    await renderSidebar({ collapsed: true, width: 300, onWidthChange })
    const handle = screen.getByRole('separator', { name: 'Resize sidebar' })
    Object.assign(handle, {
      setPointerCapture: () => undefined,
      hasPointerCapture: () => false,
    })
    const drag = (toX: number) => {
      fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: SIDEBAR_RAIL_WIDTH })
      fireEvent.pointerMove(handle, { pointerId: 1, clientX: toX })
      fireEvent.pointerUp(handle, { pointerId: 1, clientX: toX })
    }

    drag(SIDEBAR_RAIL_WIDTH + 80)
    expect(onWidthChange, 'short drag stays on the rail').not.toHaveBeenCalled()

    drag(SIDEBAR_RAIL_WIDTH + 120)
    expect(onWidthChange).toHaveBeenCalledWith(SIDEBAR_RAIL_WIDTH + 120)
  })

  it('reorders unpinned bots by drag and restores the saved order across reload', async () => {
    await renderSidebar({ width: 272 })
    const unpinnedList = () => screen.getByRole('list', { name: 'Bots' })
    const botNames = () =>
      within(unpinnedList())
        .getAllByRole('button')
        .map((button) => button.querySelector('.bot-row-name')?.textContent)

    expect(botNames()).toEqual(['Chief', 'Research', 'Writing'])

    const writing = within(unpinnedList()).getByRole('button', { name: /Writing/ })
    const chief = within(unpinnedList()).getByRole('button', { name: /Chief/ })
    fireEvent.dragStart(writing)
    fireEvent.dragOver(chief)
    fireEvent.drop(chief)
    fireEvent.dragEnd(writing)

    expect(botNames()).toEqual(['Writing', 'Chief', 'Research'])
    expect(loadAgentOrder()).toEqual(['writing', 'chief', 'research'])
    expect(window.localStorage.getItem(AGENT_ORDER_KEY)).toBe(
      JSON.stringify(['writing', 'chief', 'research']),
    )

    cleanup()
    resetAgentOrderCache()
    await renderSidebar({ width: 272 })
    expect(botNames()).toEqual(['Writing', 'Chief', 'Research'])
  })

  it('reorders pinned bots among pins, blocks cross-section drags, and survives reload', async () => {
    savePinnedAgents(['chief', 'research'])
    await renderSidebar({ width: 272 })
    const pinnedGroup = () => screen.getByRole('group', { name: 'Pinned bots' })
    const pinnedNames = () =>
      within(pinnedGroup())
        .getAllByRole('button')
        .map((button) => button.querySelector('.agent-tile-name')?.textContent)

    expect(pinnedNames()).toEqual(['Chief', 'Research'])

    const research = within(pinnedGroup()).getByRole('button', { name: /Research/ })
    const chief = within(pinnedGroup()).getByRole('button', { name: /Chief/ })
    const writing = within(screen.getByRole('list', { name: 'Bots' })).getByRole('button', {
      name: /Writing/,
    })

    fireEvent.dragStart(research)
    fireEvent.dragOver(writing)
    fireEvent.drop(writing)
    fireEvent.dragEnd(research)
    expect(pinnedNames()).toEqual(['Chief', 'Research'])
    expect(loadPinnedAgents()).toEqual(['chief', 'research'])

    fireEvent.dragStart(research)
    fireEvent.dragOver(chief)
    fireEvent.drop(chief)
    fireEvent.dragEnd(research)

    expect(pinnedNames()).toEqual(['Research', 'Chief'])
    expect(window.localStorage.getItem(PINNED_AGENTS_KEY)).toBe(
      JSON.stringify(['research', 'chief']),
    )

    cleanup()
    resetPinnedAgentsCache()
    await renderSidebar({ width: 272 })
    expect(pinnedNames()).toEqual(['Research', 'Chief'])
  })

  it('moves a focused bot up or down with the keyboard and persists across reload', async () => {
    await renderSidebar({ width: 272 })
    const unpinnedList = () => screen.getByRole('list', { name: 'Bots' })
    const botNames = () =>
      within(unpinnedList())
        .getAllByRole('button')
        .map((button) => button.querySelector('.bot-row-name')?.textContent)

    const writing = within(unpinnedList()).getByRole('button', { name: /Writing/ })
    writing.focus()
    fireEvent.keyDown(writing, { key: 'ArrowUp', altKey: true })
    expect(botNames()).toEqual(['Chief', 'Writing', 'Research'])

    const chief = within(unpinnedList()).getByRole('button', { name: /Chief/ })
    chief.focus()
    fireEvent.keyDown(chief, { key: 'ArrowDown', altKey: true })
    expect(botNames()).toEqual(['Writing', 'Chief', 'Research'])

    cleanup()
    resetAgentOrderCache()
    await renderSidebar({ width: 272 })
    expect(botNames()).toEqual(['Writing', 'Chief', 'Research'])
  })

  it('rail expand control calls the sidebar toggle', async () => {
    const onToggleCollapsed = vi.fn()
    await renderSidebar({ collapsed: true, onToggleCollapsed })
    fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }))
    expect(onToggleCollapsed).toHaveBeenCalledTimes(1)
  })

  it('hides bots under a collapsible Hidden bots row', async () => {
    await renderSidebar({ width: 272 })
    fireEvent.contextMenu(screen.getByRole('button', { name: /Writing/ }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Hide bot' }))
    expect(loadHiddenAgents()).toEqual(['writing'])
    const toggle = screen.getByRole('button', { name: /Hidden bots 1/ })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('button', { name: /Writing/ })).toBeNull()
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('button', { name: /Writing/ })).toBeTruthy()
  })

  it('mutes and unmutes a bot from its menu', async () => {
    await notificationSettingsStore.save(NOTIFICATION_DEFAULTS)
    await renderSidebar({ width: 272 })
    const writing = () => screen.getByRole('button', { name: /Writing/ })

    fireEvent.contextMenu(writing())
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Mute notifications' }))
    await vi.waitFor(() => expect(notificationSettingsStore.get().mutedAgents).toEqual(['writing']))

    fireEvent.contextMenu(writing())
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Unmute notifications' }))
    await vi.waitFor(() => expect(notificationSettingsStore.get().mutedAgents).toEqual([]))
  })

  it('updates the sidebar theme attribute and surface colors live when appearance changes', async () => {
    appearanceStore.set({ theme: 'dark', accent: '#4c8dff', material: 'solid' })
    await renderSidebar({ width: 272 })
    const sidebar = screen.getByRole('complementary', { name: 'Bot roster' })
    expect(sidebar.getAttribute('data-theme')).toBe('dark')
    expect(window.getComputedStyle(sidebar).backgroundColor).toBe('rgb(36, 39, 43)')

    act(() => {
      appearanceStore.set({ theme: 'light', accent: '#4c8dff', material: 'solid' })
    })
    expect(sidebar.getAttribute('data-theme')).toBe('light')
    expect(window.getComputedStyle(sidebar).backgroundColor).toBe('rgb(240, 241, 243)')
    expect(document.documentElement.style.getPropertyValue('--bg-sidebar')).toBe('#f0f1f3')

    act(() => {
      appearanceStore.set({ theme: 'light', accent: '#f4f4f5', material: 'solid' })
    })
    // The accent never tints the sidebar.
    expect(window.getComputedStyle(sidebar).backgroundColor).toBe('rgb(240, 241, 243)')
  })
})
