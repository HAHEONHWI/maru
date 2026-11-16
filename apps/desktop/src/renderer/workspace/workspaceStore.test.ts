import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_LOCATION, sessionKey, sshLocation, type RunId } from '../../shared/runs'
import {
  createDefaultWorkspaceLayout,
  type WorkspaceLayoutApi,
  type WorkspaceLayoutDocument,
} from '../../shared/workspace-layout'
import { createPane, isPane, isSplit, listPanes, splitPane } from './splitTree'
import {
  closeWorkspacePane,
  flushWorkspaceLayout,
  getWorkspaceState,
  hydrateWorkspace,
  openSessionInPane,
  resetWorkspaceState,
  startWorkspacePersistence,
  toggleMaximize,
} from './workspaceStore'

beforeEach(() => {
  resetWorkspaceState()
  vi.useRealTimers()
})

describe('workspaceStore', () => {
  it('starts with one chat pane', () => {
    const state = getWorkspaceState()
    expect(listPanes(state.tree)).toHaveLength(1)
    expect(listPanes(state.tree)[0]).toMatchObject({ kind: 'chat' })
  })

  it('hydrates a saved tree and focuses the saved pane', () => {
    const tree = splitPane(
      createPane('chat', 'agent:main:s1', 'chat-1'),
      'chat-1',
      'row',
      createPane('terminal', 'term/local/a', 'term-1'),
      'after',
    )
    hydrateWorkspace(
      {
        ...createDefaultWorkspaceLayout(tree),
        focusedPaneId: 'term-1',
        maximizedPaneId: 'chat-1',
      },
      'Workspace layout was reset (not JSON).',
    )
    const state = getWorkspaceState()
    expect(listPanes(state.tree)).toHaveLength(2)
    expect(state.focusedPaneId).toBe('term-1')
    expect(state.maximizedPaneId).toBe('chat-1')
    expect(state.hydrated).toBe(true)
    expect(state.loadNotice).toContain('reset')
  })

  it('debounces persistence patches after hydrate', async () => {
    vi.useFakeTimers()
    const saved: { current: WorkspaceLayoutDocument | null } = { current: null }
    const api: WorkspaceLayoutApi = {
      get: async () => ({
        document: createDefaultWorkspaceLayout(createPane('chat', null, 'chat-1')),
        notice: null,
      }),
      set: async (patch) => {
        saved.current = {
          ...createDefaultWorkspaceLayout(patch.tree),
          focusedPaneId: patch.focusedPaneId,
          maximizedPaneId: patch.maximizedPaneId,
          poppedOut: patch.poppedOut,
          paneZooms: patch.paneZooms,
        }
        return saved.current
      },
    }
    await startWorkspacePersistence(api)
    openSessionInPane(sessionKey({ kind: 'run', location: LOCAL_LOCATION, id: 'r1' as RunId }))
    expect(saved.current).toBeNull()
    await vi.advanceTimersByTimeAsync(300)
    await flushWorkspaceLayout()
    expect(
      saved.current?.tree && listPanes(saved.current.tree).some((pane) => pane.kind === 'run'),
    ).toBe(true)
  })

  it('splits to the right when opening a run and focuses the new pane', () => {
    const key = sessionKey({ kind: 'run', location: LOCAL_LOCATION, id: 'r1' as RunId })
    openSessionInPane(key)
    const state = getWorkspaceState()
    expect(isSplit(state.tree)).toBe(true)
    const panes = listPanes(state.tree)
    expect(panes).toHaveLength(2)
    expect(panes.some((pane) => pane.kind === 'run' && pane.ref === key)).toBe(true)
    expect(state.focusedPaneId).toBe(panes.find((pane) => pane.ref === key)?.id)
  })

  it('focuses an existing pane instead of splitting again', () => {
    const key = sessionKey({ kind: 'term', location: LOCAL_LOCATION, id: 't1' as RunId })
    openSessionInPane(key)
    const first = getWorkspaceState()
    openSessionInPane(key)
    const second = getWorkspaceState()
    expect(listPanes(second.tree)).toHaveLength(listPanes(first.tree).length)
    expect(second.focusedPaneId).toBe(first.focusedPaneId)
  })

  it('can show two terminals at once', () => {
    const a = sessionKey({ kind: 'term', location: LOCAL_LOCATION, id: 'local' as RunId })
    const b = sessionKey({
      kind: 'term',
      location: sshLocation('home-server'),
      id: 'remote' as RunId,
    })
    openSessionInPane(a)
    openSessionInPane(b)
    const panes = listPanes(getWorkspaceState().tree)
    expect(panes.filter((pane) => pane.kind === 'terminal')).toHaveLength(2)
  })

  it('closing a run pane keeps other panes and never leaves an empty tree', () => {
    const key = sessionKey({ kind: 'run', location: LOCAL_LOCATION, id: 'r1' as RunId })
    openSessionInPane(key)
    const runPane = listPanes(getWorkspaceState().tree).find((pane) => pane.ref === key)
    expect(runPane).toBeTruthy()
    if (!runPane) throw new Error('expected run pane')
    closeWorkspacePane(runPane.id)
    const state = getWorkspaceState()
    expect(listPanes(state.tree).some((pane) => pane.ref === key)).toBe(false)
    expect(listPanes(state.tree).length).toBeGreaterThan(0)
    expect(isPane(state.tree) || isSplit(state.tree)).toBe(true)
  })

  it('toggles maximize on a pane', () => {
    const paneId = getWorkspaceState().focusedPaneId
    toggleMaximize(paneId)
    expect(getWorkspaceState().maximizedPaneId).toBe(paneId)
    toggleMaximize(paneId)
    expect(getWorkspaceState().maximizedPaneId).toBeNull()
  })
})
