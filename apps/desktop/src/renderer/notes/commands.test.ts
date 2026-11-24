import { describe, expect, it } from 'vitest'
import { findPaneByRef, findTabGroup, isSplit, listPanes } from '../workspace/splitTree'
import { getWorkspaceState, resetWorkspaceState } from '../workspace/workspaceStore'
import { openNoteTab, openNotesHome } from './commands'

describe('opening notes', () => {
  it('opens a note as a tab in the default group and can open a second pane', () => {
    resetWorkspaceState()
    const home = openNotesHome()
    const first = openNoteTab('note-plan')
    const again = openNoteTab('note-plan')
    const second = openNoteTab('note-plan', true)
    const state = getWorkspaceState()
    expect(again).toBe(first)
    expect(second).not.toBe(first)
    expect(isSplit(state.tree) && state.tree.direction).toBe('row')
    const group = findTabGroup(state.tree, first)
    expect(group?.tabs.map((tab) => tab.id)).toEqual([home, first, second])
    expect(findPaneByRef(state.tree, 'note-plan', 'note')?.id).toBe(first)
    const notes = listPanes(state.tree).filter((pane) => pane.kind === 'note')
    expect(notes).toHaveLength(2)
    expect(listPanes(state.tree).some((pane) => pane.id === home && pane.kind === 'notes')).toBe(
      true,
    )
    expect(state.focusedPaneId).toBe(second)
    resetWorkspaceState()
  })
})
