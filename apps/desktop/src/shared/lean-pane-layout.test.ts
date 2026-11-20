import { describe, expect, it } from 'vitest'
import { LEAN_PANE_REFERENCE_LAYOUT } from './pane-activity'
import { createLeanPaneReferenceLayout } from './lean-pane-layout'
import { listPaneIds } from './workspace-layout'

describe('createLeanPaneReferenceLayout', () => {
  it('matches the #123 reference pane counts including one pop-out', () => {
    const layout = createLeanPaneReferenceLayout()
    const mainIds = listPaneIds(layout.tree)
    const kinds = [
      ...mainIds.map((id) => {
        const find = (node: typeof layout.tree): string | null => {
          if (node.type === 'pane') return node.id === id ? node.kind : null
          if (node.type === 'tabs') return node.tabs.find((tab) => tab.id === id)?.kind ?? null
          for (const child of node.children) {
            const hit = find(child)
            if (hit) return hit
          }
          return null
        }
        return find(layout.tree)
      }),
      layout.poppedOut[0]?.pane.kind,
    ]

    const chat = kinds.filter((kind) => kind === 'chat').length
    const terminalOrRun = kinds.filter((kind) => kind === 'terminal' || kind === 'run').length
    const browser = kinds.filter((kind) => kind === 'browser').length

    expect(chat).toBe(LEAN_PANE_REFERENCE_LAYOUT.chat)
    expect(terminalOrRun).toBe(LEAN_PANE_REFERENCE_LAYOUT.terminalOrRun)
    expect(browser).toBe(LEAN_PANE_REFERENCE_LAYOUT.browser)
    expect(layout.poppedOut).toHaveLength(LEAN_PANE_REFERENCE_LAYOUT.poppedOutWindows)
  })
})
