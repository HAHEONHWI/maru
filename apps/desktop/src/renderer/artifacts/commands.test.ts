import { describe, expect, it } from 'vitest'
import { findPaneByRef, findTabGroup, isSplit, listPanes } from '../workspace/splitTree'
import { getWorkspaceState, resetWorkspaceState } from '../workspace/workspaceStore'
import { openDocumentTab, openArtifactsHome } from './commands'

describe('opening documents', () => {
  it('opens a document as a tab in the default group and can open a second pane', () => {
    resetWorkspaceState()
    const home = openArtifactsHome()
    const first = openDocumentTab('document-plan')
    const again = openDocumentTab('document-plan')
    const second = openDocumentTab('document-plan', true)
    const state = getWorkspaceState()
    expect(again).toBe(first)
    expect(second).not.toBe(first)
    expect(isSplit(state.tree) && state.tree.direction).toBe('row')
    const group = findTabGroup(state.tree, first)
    expect(group?.tabs.map((tab) => tab.id)).toEqual([home, first, second])
    expect(findPaneByRef(state.tree, 'doc:document-plan', 'artifact')?.id).toBe(first)
    const documents = listPanes(state.tree).filter(
      (pane) =>
        pane.kind === 'artifact' && typeof pane.ref === 'string' && pane.ref.startsWith('doc:'),
    )
    expect(documents).toHaveLength(2)
    expect(
      listPanes(state.tree).some(
        (pane) => pane.id === home && pane.kind === 'artifact' && pane.ref === 'list',
      ),
    ).toBe(true)
    expect(state.focusedPaneId).toBe(second)
    resetWorkspaceState()
  })
})
