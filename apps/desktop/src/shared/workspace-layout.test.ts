import { describe, expect, it } from 'vitest'
import {
  createDefaultTree,
  createDefaultWorkspaceLayout,
  describeLayoutNotice,
  parseWorkspaceLayoutDocument,
  parseWorkspaceLayoutPatch,
  WORKSPACE_LAYOUT_VERSION,
} from './workspace-layout'

describe('createDefaultWorkspaceLayout', () => {
  it('starts with one chat pane and version 1', () => {
    const doc = createDefaultWorkspaceLayout()
    expect(doc.version).toBe(WORKSPACE_LAYOUT_VERSION)
    expect(doc.tree).toMatchObject({ type: 'pane', kind: 'chat', ref: null })
    expect(doc.focusedPaneId).toBe(doc.tree.type === 'pane' ? doc.tree.id : null)
    expect(doc.poppedOut).toEqual([])
    expect(doc.mainWindow).toBeNull()
  })
})

describe('parseWorkspaceLayoutDocument', () => {
  it('round-trips a valid v1 document', () => {
    const tree = {
      type: 'split' as const,
      id: 'split-1',
      direction: 'row' as const,
      children: [
        { type: 'pane' as const, id: 'chat-1', kind: 'chat' as const, ref: 'agent:main:s1' },
        { type: 'pane' as const, id: 'term-1', kind: 'terminal' as const, ref: 'term/local/a' },
      ],
      sizes: [0.4, 0.6],
    }
    const raw = {
      version: 1,
      tree,
      focusedPaneId: 'term-1',
      maximizedPaneId: null,
      mainWindow: {
        bounds: { x: 10, y: 20, width: 1200, height: 800 },
        isMaximized: false,
        displayId: 1,
      },
      poppedOut: [
        {
          id: 'pop-1',
          pane: { type: 'pane', id: 'run-1', kind: 'run', ref: 'run/local/r1' },
          bounds: { x: 100, y: 100, width: 640, height: 480 },
          displayId: null,
        },
      ],
      paneZooms: { 'browser-1': 110 },
    }
    const parsed = parseWorkspaceLayoutDocument(raw)
    expect(parsed).toEqual(raw)
  })

  it('rejects a corrupted tree and a newer version without throwing', () => {
    expect(parseWorkspaceLayoutDocument('{ nope')).toEqual({ error: 'not an object' })
    expect(parseWorkspaceLayoutDocument({ version: 1, tree: { type: 'pane' } })).toEqual({
      error: 'invalid tree',
    })
    expect(parseWorkspaceLayoutDocument({ version: 99, tree: createDefaultTree() })).toEqual({
      error: 'newer version 99',
      newerVersion: 99,
    })
  })

  it('clears focused/maximized ids that are not in the tree', () => {
    const parsed = parseWorkspaceLayoutDocument({
      version: 1,
      tree: createDefaultTree('chat-1'),
      focusedPaneId: 'gone',
      maximizedPaneId: 'gone',
    })
    expect(parsed).toMatchObject({
      version: 1,
      focusedPaneId: 'chat-1',
      maximizedPaneId: null,
    })
  })

  it('rejects split sizes that do not sum to 1', () => {
    expect(
      parseWorkspaceLayoutDocument({
        version: 1,
        tree: {
          type: 'split',
          id: 's',
          direction: 'row',
          children: [
            { type: 'pane', id: 'a', kind: 'chat', ref: null },
            { type: 'pane', id: 'b', kind: 'run', ref: null },
          ],
          sizes: [0.2, 0.2],
        },
      }),
    ).toEqual({ error: 'invalid tree' })
  })
})

describe('parseWorkspaceLayoutPatch', () => {
  it('accepts a tree patch', () => {
    const tree = createDefaultTree('chat-2')
    expect(
      parseWorkspaceLayoutPatch({
        tree,
        focusedPaneId: 'chat-2',
        maximizedPaneId: null,
        poppedOut: [],
        paneZooms: {},
      }),
    ).toEqual({
      tree,
      focusedPaneId: 'chat-2',
      maximizedPaneId: null,
      poppedOut: [],
      paneZooms: {},
    })
  })

  it('rejects a bad patch', () => {
    expect(parseWorkspaceLayoutPatch(null)).toBe('not an object')
    expect(parseWorkspaceLayoutPatch({ tree: { type: 'pane' } })).toBe('invalid tree')
  })
})

describe('describeLayoutNotice', () => {
  it('explains invalid and newer fallbacks', () => {
    expect(describeLayoutNotice({ kind: 'invalid', detail: 'not JSON' })).toContain('reset')
    expect(describeLayoutNotice({ kind: 'newer', version: 3 })).toContain('newer Maru')
  })
})
