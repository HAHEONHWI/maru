import { LEAN_PANE_REFERENCE_LAYOUT } from './pane-activity'
import {
  createDefaultWorkspaceLayout,
  type LayoutNode,
  type PaneNode,
  type PoppedOutWindowV1,
  type WorkspaceLayoutDocument,
} from './workspace-layout'

/**
 * Builds the #123 reference layout used by `--measure-memory-panes`:
 * 1 chat + 6 terminal/run panes + 2 browser panes, with one terminal popped out.
 */
export function createLeanPaneReferenceLayout(): WorkspaceLayoutDocument {
  const chat: PaneNode = { type: 'pane', id: 'chat-1', kind: 'chat', ref: null }
  const terms: PaneNode[] = Array.from(
    { length: LEAN_PANE_REFERENCE_LAYOUT.terminalOrRun },
    (_, i) => {
      const n = i + 1
      const kind = n % 2 === 0 ? 'run' : 'terminal'
      return {
        type: 'pane',
        id: `${kind}-${n}`,
        kind,
        ref: `local:${kind === 'terminal' ? 'term' : 'run'}:measure-${n}`,
      }
    },
  )
  const browsers: PaneNode[] = Array.from(
    { length: LEAN_PANE_REFERENCE_LAYOUT.browser },
    (_, i) => ({
      type: 'pane',
      id: `browser-${i + 1}`,
      kind: 'browser' as const,
      ref: i === 0 ? 'https://example.com' : 'https://example.org',
    }),
  )

  const [popped, ...mainTerms] = terms
  const browserMain = browsers[0]
  const browserSide = browsers[1]
  if (!popped || !browserMain || !browserSide) {
    throw new Error('lean reference layout needs terminal and browser panes')
  }

  const rightColumn: LayoutNode = {
    type: 'split',
    id: 'split-right',
    direction: 'column',
    children: [...mainTerms.slice(0, 3), browserMain],
    sizes: [0.25, 0.25, 0.25, 0.25],
  }
  const leftColumn: LayoutNode = {
    type: 'split',
    id: 'split-left',
    direction: 'column',
    children: [chat, ...mainTerms.slice(3), browserSide],
    sizes: [0.34, 0.22, 0.22, 0.22],
  }
  const tree: LayoutNode = {
    type: 'split',
    id: 'split-root',
    direction: 'row',
    children: [leftColumn, rightColumn],
    sizes: [0.45, 0.55],
  }

  const poppedOut: PoppedOutWindowV1[] = [
    {
      id: 'popout-measure-1',
      pane: popped,
      bounds: { x: 80, y: 80, width: 720, height: 480 },
      displayId: null,
    },
  ]

  return {
    ...createDefaultWorkspaceLayout(tree),
    focusedPaneId: chat.id,
    maximizedPaneId: null,
    poppedOut,
  }
}
