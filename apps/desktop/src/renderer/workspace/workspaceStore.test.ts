import { beforeEach, describe, expect, it } from 'vitest'
import { LOCAL_LOCATION, sessionKey, sshLocation, type RunId } from '../../shared/runs'
import { isPane, isSplit, listPanes } from './splitTree'
import {
  closeWorkspacePane,
  getWorkspaceState,
  openSessionInPane,
  resetWorkspaceState,
  toggleMaximize,
} from './workspaceStore'

beforeEach(() => {
  resetWorkspaceState()
})

describe('workspaceStore', () => {
  it('starts with one chat pane', () => {
    const state = getWorkspaceState()
    expect(listPanes(state.tree)).toHaveLength(1)
    expect(listPanes(state.tree)[0]).toMatchObject({ kind: 'chat' })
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
