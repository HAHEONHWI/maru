import { describe, expect, it, beforeEach } from 'vitest'
import {
  closePane,
  createDefaultLayout,
  createPane,
  evenSplit,
  findNeighborPane,
  findPane,
  findPaneByRef,
  listPanes,
  nudgeSplit,
  parseLayoutDocument,
  resetPaneIds,
  resizeSplit,
  serializeLayout,
  splitPane,
  swapPanes,
  updatePane,
  type LayoutNode,
  type SplitNode,
} from './splitTree'

beforeEach(() => {
  resetPaneIds()
})

function asSplit(node: LayoutNode): SplitNode {
  expect(node.type).toBe('split')
  return node as SplitNode
}

describe('createDefaultLayout', () => {
  it('starts with one chat pane', () => {
    const layout = createDefaultLayout()
    expect(layout).toMatchObject({ type: 'pane', kind: 'chat', ref: null })
    expect(listPanes(layout)).toHaveLength(1)
  })
})

describe('splitPane', () => {
  it('splits a leaf into a row with equal sizes', () => {
    const chat = createPane('chat', null, 'chat-1')
    const term = createPane('terminal', 'term/local/a', 'term-1')
    const next = asSplit(splitPane(chat, 'chat-1', 'row', term, 'after'))
    expect(next.direction).toBe('row')
    expect(next.sizes).toEqual([0.5, 0.5])
    expect(next.children.map((child) => child.id)).toEqual(['chat-1', 'term-1'])
  })

  it('joins a same-direction split instead of nesting', () => {
    let tree: LayoutNode = createPane('chat', null, 'chat-1')
    tree = splitPane(tree, 'chat-1', 'row', createPane('terminal', 't1', 'term-1'), 'after')
    tree = splitPane(tree, 'term-1', 'row', createPane('run', 'r1', 'run-1'), 'after')
    const split = asSplit(tree)
    expect(split.children).toHaveLength(3)
    expect(sum(split.sizes)).toBeCloseTo(1)
    for (const size of split.sizes) expect(size).toBeCloseTo(1 / 3)
  })

  it('gives a joined pane an even share and keeps the user ratio between the others', () => {
    let tree: LayoutNode = createPane('chat', null, 'chat-1')
    tree = splitPane(tree, 'chat-1', 'row', createPane('terminal', 't1', 'term-1'), 'after')
    tree = resizeSplit(tree, asSplit(tree).id, [0.75, 0.25])
    const split = asSplit(
      splitPane(tree, 'term-1', 'row', createPane('run', 'r1', 'run-1'), 'after'),
    )
    expect(split.children.map((child) => child.id)).toEqual(['chat-1', 'term-1', 'run-1'])
    expect(split.sizes[0]).toBeCloseTo(0.5)
    expect(split.sizes[1]).toBeCloseTo(1 / 6)
    expect(split.sizes[2]).toBeCloseTo(1 / 3)
  })

  it('nests when the direction differs', () => {
    let tree: LayoutNode = createPane('chat', null, 'chat-1')
    tree = splitPane(tree, 'chat-1', 'row', createPane('terminal', 't1', 'term-1'), 'after')
    tree = splitPane(tree, 'term-1', 'column', createPane('run', 'r1', 'run-1'), 'after')
    const root = asSplit(tree)
    expect(root.direction).toBe('row')
    expect(root.children[1]?.type).toBe('split')
    const nestedChild = root.children[1]
    expect(nestedChild?.type).toBe('split')
    if (nestedChild?.type !== 'split') throw new Error('expected nested split')
    expect(nestedChild.direction).toBe('column')
    expect(nestedChild.children.map((child) => child.id)).toEqual(['term-1', 'run-1'])
  })
})

describe('closePane', () => {
  it('replaces the last pane with a fresh chat pane', () => {
    const alone = createPane('terminal', 't1', 'term-1')
    const next = closePane(alone, 'term-1')
    expect(next.type).toBe('pane')
    expect(next).toMatchObject({ kind: 'chat', ref: null })
    expect(next.id).not.toBe('term-1')
  })

  it('collapses a split to the remaining sibling', () => {
    let tree: LayoutNode = createPane('chat', null, 'chat-1')
    tree = splitPane(tree, 'chat-1', 'row', createPane('run', 'r1', 'run-1'), 'after')
    const next = closePane(tree, 'run-1')
    expect(next).toMatchObject({ type: 'pane', id: 'chat-1', kind: 'chat' })
  })

  it('never leaves an empty inner node', () => {
    let tree: LayoutNode = createPane('chat', null, 'chat-1')
    tree = splitPane(tree, 'chat-1', 'row', createPane('terminal', 't1', 'term-1'), 'after')
    tree = splitPane(tree, 'term-1', 'column', createPane('run', 'r1', 'run-1'), 'after')
    tree = closePane(tree, 'term-1')
    tree = closePane(tree, 'run-1')
    expect(tree).toMatchObject({ type: 'pane', id: 'chat-1' })
    expect(listPanes(tree).every((pane) => pane.type === 'pane')).toBe(true)
  })

  it('closing the terminal next to a chat keeps the chat pane, its id and ref', () => {
    let tree: LayoutNode = createPane('chat', 'agent:research:main', 'chat-1')
    tree = splitPane(tree, 'chat-1', 'row', createPane('terminal', 't1', 'term-1'), 'after')
    const next = closePane(tree, 'term-1')
    expect(next).toEqual({ type: 'pane', id: 'chat-1', kind: 'chat', ref: 'agent:research:main' })
  })

  it('closing the chat next to a terminal keeps the terminal pane', () => {
    let tree: LayoutNode = createPane('chat', 'agent:research:main', 'chat-1')
    tree = splitPane(tree, 'chat-1', 'row', createPane('terminal', 't1', 'term-1'), 'after')
    expect(closePane(tree, 'chat-1')).toEqual({
      type: 'pane',
      id: 'term-1',
      kind: 'terminal',
      ref: 't1',
    })
  })

  it('removes only the closed pane from a row of three and keeps the order', () => {
    let tree: LayoutNode = createPane('chat', 'c', 'chat-1')
    tree = splitPane(tree, 'chat-1', 'row', createPane('terminal', 't1', 'term-1'), 'after')
    tree = splitPane(tree, 'term-1', 'row', createPane('browser', 'https://example.com', 'web-1'))
    const before = asSplit(tree)
    const next = asSplit(closePane(tree, 'term-1'))
    expect(next.id).toBe(before.id)
    expect(next.children.map((child) => child.id)).toEqual(['chat-1', 'web-1'])
    expect(next.sizes.reduce((total, size) => total + size, 0)).toBeCloseTo(1)
    expect(next.sizes[0]).toBeCloseTo(0.5)
  })

  it('in a nested split, closing one pane leaves its siblings and their positions alone', () => {
    // chat | (terminal / browser)
    let tree: LayoutNode = createPane('chat', 'c', 'chat-1')
    tree = splitPane(tree, 'chat-1', 'row', createPane('terminal', 't1', 'term-1'), 'after')
    tree = splitPane(tree, 'term-1', 'column', createPane('browser', 'u', 'web-1'), 'after')
    tree = resizeSplit(tree, asSplit(tree).id, [0.7, 0.3])
    const root = asSplit(tree)

    const next = asSplit(closePane(tree, 'web-1'))
    expect(next.id).toBe(root.id)
    expect(next.direction).toBe('row')
    expect(next.children).toEqual([
      { type: 'pane', id: 'chat-1', kind: 'chat', ref: 'c' },
      { type: 'pane', id: 'term-1', kind: 'terminal', ref: 't1' },
    ])
    expect(next.sizes[0]).toBeCloseTo(0.7)
    expect(next.sizes[1]).toBeCloseTo(0.3)
  })

  it('collapses an inner split only when it is left with one child', () => {
    // (chat / terminal) | browser: closing the browser keeps the column split whole.
    let tree: LayoutNode = createPane('chat', 'c', 'chat-1')
    tree = splitPane(tree, 'chat-1', 'row', createPane('browser', 'u', 'web-1'), 'after')
    tree = splitPane(tree, 'chat-1', 'column', createPane('terminal', 't1', 'term-1'), 'after')
    const inner = asSplit(asSplit(tree).children[0] as LayoutNode)

    const next = asSplit(closePane(tree, 'web-1'))
    expect(next.id).toBe(inner.id)
    expect(next.direction).toBe('column')
    expect(next.children.map((child) => child.id)).toEqual(['chat-1', 'term-1'])
  })

  it('ignores an unknown pane id', () => {
    let tree: LayoutNode = createPane('chat', 'c', 'chat-1')
    tree = splitPane(tree, 'chat-1', 'row', createPane('terminal', 't1', 'term-1'), 'after')
    expect(closePane(tree, 'missing')).toBe(tree)
  })
})

describe('resizeSplit', () => {
  it('renormalizes sizes so they sum to 1', () => {
    let tree: LayoutNode = createPane('chat', null, 'chat-1')
    tree = splitPane(tree, 'chat-1', 'row', createPane('run', 'r1', 'run-1'), 'after')
    const split = asSplit(tree)
    const next = asSplit(resizeSplit(tree, split.id, [2, 1]))
    expect(next.sizes[0]).toBeCloseTo(2 / 3)
    expect(next.sizes[1]).toBeCloseTo(1 / 3)
    expect(sum(next.sizes)).toBeCloseTo(1)
  })

  it('evenSplit makes equal fractions', () => {
    let tree: LayoutNode = createPane('chat', null, 'chat-1')
    tree = splitPane(tree, 'chat-1', 'row', createPane('terminal', 't1', 'term-1'), 'after')
    tree = splitPane(tree, 'term-1', 'row', createPane('run', 'r1', 'run-1'), 'after')
    const split = asSplit(tree)
    const next = asSplit(evenSplit(tree, split.id))
    expect(next.sizes).toEqual([1 / 3, 1 / 3, 1 / 3])
  })

  it('nudgeSplit moves the boundary by a fraction of the parent', () => {
    let tree: LayoutNode = createPane('chat', null, 'chat-1')
    tree = splitPane(tree, 'chat-1', 'row', createPane('run', 'r1', 'run-1'), 'after')
    const split = asSplit(tree)
    const grown = asSplit(nudgeSplit(tree, split.id, 0, 0.02))
    expect(grown.sizes[0]).toBeCloseTo(0.52)
    expect(grown.sizes[1]).toBeCloseTo(0.48)
    expect(sum(grown.sizes)).toBeCloseTo(1)
  })
})

describe('updatePane and find', () => {
  it('updates a pane ref and finds it by ref', () => {
    const chat = createPane('chat', null, 'chat-1')
    const next = updatePane(chat, 'chat-1', { ref: 'agent:bot:main' })
    expect(findPane(next, 'chat-1')?.ref).toBe('agent:bot:main')
    expect(findPaneByRef(next, 'agent:bot:main', 'chat')?.id).toBe('chat-1')
  })
})

describe('swapPanes', () => {
  it('swaps content while keeping slot ids', () => {
    let tree: LayoutNode = createPane('chat', null, 'chat-1')
    tree = splitPane(tree, 'chat-1', 'row', createPane('run', 'r1', 'run-1'), 'after')
    const swapped = swapPanes(tree, 'chat-1', 'run-1')
    expect(findPane(swapped, 'chat-1')).toMatchObject({ kind: 'run', ref: 'r1' })
    expect(findPane(swapped, 'run-1')).toMatchObject({ kind: 'chat', ref: null })
  })
})

describe('findNeighborPane', () => {
  it('finds left and right neighbors in a row', () => {
    let tree: LayoutNode = createPane('chat', null, 'chat-1')
    tree = splitPane(tree, 'chat-1', 'row', createPane('terminal', 't1', 'term-1'), 'after')
    expect(findNeighborPane(tree, 'chat-1', 'right')?.id).toBe('term-1')
    expect(findNeighborPane(tree, 'term-1', 'left')?.id).toBe('chat-1')
    expect(findNeighborPane(tree, 'chat-1', 'left')).toBeNull()
    expect(findNeighborPane(tree, 'chat-1', 'up')).toBeNull()
  })

  it('finds up and down neighbors in a column', () => {
    let tree: LayoutNode = createPane('chat', null, 'chat-1')
    tree = splitPane(tree, 'chat-1', 'column', createPane('run', 'r1', 'run-1'), 'after')
    expect(findNeighborPane(tree, 'chat-1', 'down')?.id).toBe('run-1')
    expect(findNeighborPane(tree, 'run-1', 'up')?.id).toBe('chat-1')
  })

  it('crosses nested splits to the nearest overlapping pane', () => {
    let tree: LayoutNode = createPane('chat', null, 'chat-1')
    tree = splitPane(tree, 'chat-1', 'row', createPane('terminal', 't1', 'term-1'), 'after')
    tree = splitPane(tree, 'term-1', 'column', createPane('run', 'r1', 'run-1'), 'after')
    // chat | (term / run) — chat's right neighbor is term (top of the column)
    expect(findNeighborPane(tree, 'chat-1', 'right')?.id).toBe('term-1')
    expect(findNeighborPane(tree, 'run-1', 'left')?.id).toBe('chat-1')
    expect(findNeighborPane(tree, 'term-1', 'down')?.id).toBe('run-1')
  })
})

describe('serializeLayout', () => {
  it('round-trips a tree document', () => {
    let tree: LayoutNode = createPane('chat', 's1', 'chat-1')
    tree = splitPane(tree, 'chat-1', 'column', createPane('terminal', 't1', 'term-1'), 'after')
    const doc = serializeLayout(tree, 'chat-1', null)
    expect(parseLayoutDocument(doc)).toEqual(doc)
    expect(doc.poppedOut).toEqual([])
    expect(doc.mainWindow).toBeNull()
  })

  it('rejects an unknown or invalid document', () => {
    expect(parseLayoutDocument({ version: 3, tree: createDefaultLayout() })).toBeNull()
    expect(parseLayoutDocument({ version: 1, tree: { type: 'pane' } })).toBeNull()
    expect(
      parseLayoutDocument({
        version: 1,
        tree: {
          type: 'split',
          id: 's',
          direction: 'row',
          children: [],
          sizes: [],
        },
      }),
    ).toBeNull()
  })
})

function sum(sizes: readonly number[]): number {
  return sizes.reduce((total, size) => total + size, 0)
}
