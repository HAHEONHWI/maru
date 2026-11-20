import { beforeEach, describe, expect, it } from 'vitest'
import {
  activateTab,
  addTab,
  closePane,
  createPane,
  createTabGroup,
  detachTabToSplit,
  findNeighborPane,
  findPane,
  findTabGroup,
  isActivePane,
  listPaneBoxes,
  listPanes,
  listTabGroups,
  moveIntoTabGroup,
  reorderTab,
  resetPaneIds,
  splitPane,
  swapPanes,
  updatePane,
  wrapInTabGroup,
  type LayoutNode,
  type SplitNode,
  type TabsNode,
} from './splitTree'

beforeEach(() => {
  resetPaneIds()
})

const chat = createPane('chat', 'agent:main:main', 'chat-1')
const term = createPane('terminal', 'term/local/a', 'term-1')
const web = createPane('browser', 'https://example.com/', 'web-1')
const run = createPane('run', 'run/local/r1', 'run-1')

function layout(): LayoutNode {
  return splitPane(chat, 'chat-1', 'row', createTabGroup([term, web], 'web-1', 'tabs-1'))
}

function group(tree: LayoutNode, id = 'tabs-1'): TabsNode {
  const found = listTabGroups(tree).find((node) => node.id === id)
  expect(found).toBeTruthy()
  return found as TabsNode
}

function tabIds(tree: LayoutNode, id = 'tabs-1'): string[] {
  return group(tree, id).tabs.map((tab) => tab.id)
}

describe('tab groups in the split tree', () => {
  it('lists every tab as a pane and finds the group that holds it', () => {
    const tree = layout()
    expect(listPanes(tree).map((pane) => pane.id)).toEqual(['chat-1', 'term-1', 'web-1'])
    expect(findPane(tree, 'term-1')).toEqual(term)
    expect(findTabGroup(tree, 'term-1')?.id).toBe('tabs-1')
    expect(findTabGroup(tree, 'chat-1')).toBeNull()
    expect(isActivePane(tree, 'web-1')).toBe(true)
    expect(isActivePane(tree, 'term-1')).toBe(false)
    expect(isActivePane(tree, 'chat-1')).toBe(true)
  })

  it('adds a tab at the end or at an index and makes it active', () => {
    const end = addTab(layout(), 'tabs-1', run)
    expect(tabIds(end)).toEqual(['term-1', 'web-1', 'run-1'])
    expect(group(end).activeId).toBe('run-1')

    const front = addTab(layout(), 'tabs-1', run, 0)
    expect(tabIds(front)).toEqual(['run-1', 'term-1', 'web-1'])
    expect(() => addTab(layout(), 'tabs-1', term)).toThrow(/already in tree/)
  })

  it('switches the active tab without touching the other nodes', () => {
    const tree = layout()
    const next = activateTab(tree, 'term-1')
    expect(group(next).activeId).toBe('term-1')
    expect(activateTab(next, 'term-1')).toBe(next)
    expect(activateTab(tree, 'chat-1')).toBe(tree)
  })

  it('reorders tabs inside a group and clamps the index', () => {
    const tree = addTab(layout(), 'tabs-1', run)
    expect(tabIds(reorderTab(tree, 'run-1', 0))).toEqual(['run-1', 'term-1', 'web-1'])
    expect(tabIds(reorderTab(tree, 'term-1', 99))).toEqual(['web-1', 'run-1', 'term-1'])
    expect(reorderTab(tree, 'term-1', 0)).toBe(tree)
  })

  it('closing the active tab activates its right neighbor, then the left one', () => {
    const tree = activateTab(addTab(layout(), 'tabs-1', run), 'web-1')
    const closed = closePane(tree, 'web-1')
    expect(tabIds(closed)).toEqual(['term-1', 'run-1'])
    expect(group(closed).activeId).toBe('run-1')
    const last = closePane(closed, 'run-1')
    expect(group(last).activeId).toBe('term-1')
  })

  it('closing an inactive tab keeps the active one', () => {
    const closed = closePane(layout(), 'term-1')
    expect(tabIds(closed)).toEqual(['web-1'])
    expect(group(closed).activeId).toBe('web-1')
  })

  it('closing the last tab removes the group and collapses the split', () => {
    const tree = closePane(closePane(layout(), 'term-1'), 'web-1')
    expect(tree).toEqual(chat)
  })

  it('splitting a tab splits around its whole group', () => {
    const tree = splitPane(layout(), 'term-1', 'column', run)
    const root = tree as SplitNode
    expect(root.direction).toBe('row')
    const right = root.children[1] as SplitNode
    expect(right.type).toBe('split')
    expect(right.direction).toBe('column')
    expect(right.children.map((child) => child.id)).toEqual(['tabs-1', 'run-1'])
  })

  it('detaches a tab into its own pane next to the group', () => {
    const tree = detachTabToSplit(layout(), 'term-1')
    const root = tree as SplitNode
    expect(root.children.map((child) => child.id)).toEqual(['chat-1', 'tabs-1', 'term-1'])
    expect(tabIds(tree)).toEqual(['web-1'])
    expect(root.sizes.reduce((sum, size) => sum + size, 0)).toBeCloseTo(1)
  })

  it('detaching the only tab turns the group back into a plain pane', () => {
    const single = closePane(layout(), 'term-1')
    const tree = detachTabToSplit(single, 'web-1')
    expect(listTabGroups(tree)).toEqual([])
    expect((tree as SplitNode).children.map((child) => child.id)).toEqual(['chat-1', 'web-1'])
  })

  it('detaches below the group when asked for a column', () => {
    const tree = detachTabToSplit(layout(), 'web-1', 'column', 'before')
    const right = (tree as SplitNode).children[1] as SplitNode
    expect(right.direction).toBe('column')
    expect(right.children.map((child) => child.id)).toEqual(['web-1', 'tabs-1'])
    expect(group(tree).activeId).toBe('term-1')
  })

  it('merges a split pane into a group and removes its old slot', () => {
    const tree = splitPane(layout(), 'chat-1', 'column', run)
    const merged = moveIntoTabGroup(tree, 'run-1', 'tabs-1')
    expect(tabIds(merged)).toEqual(['term-1', 'web-1', 'run-1'])
    expect(group(merged).activeId).toBe('run-1')
    expect((merged as SplitNode).children.map((child) => child.id)).toEqual(['chat-1', 'tabs-1'])
  })

  it('moves a tab from one group to another at an index', () => {
    const second = createTabGroup([run], 'run-1', 'tabs-2')
    const tree = splitPane(layout(), 'chat-1', 'column', second)
    const moved = moveIntoTabGroup(tree, 'term-1', 'tabs-2', 0)
    expect(tabIds(moved, 'tabs-2')).toEqual(['term-1', 'run-1'])
    expect(tabIds(moved, 'tabs-1')).toEqual(['web-1'])
  })

  it('moving a tab inside its own group reorders it', () => {
    expect(tabIds(moveIntoTabGroup(layout(), 'term-1', 'tabs-1', 1))).toEqual(['web-1', 'term-1'])
  })

  it('wraps a plain pane in a new group in place', () => {
    const tree = wrapInTabGroup(splitPane(chat, 'chat-1', 'row', run), 'run-1', 'tabs-9')
    expect(group(tree, 'tabs-9').tabs).toEqual([run])
    expect(wrapInTabGroup(tree, 'run-1')).toBe(tree)
  })

  it('uses the active tab for spatial neighbors', () => {
    const tree = layout()
    expect(listPaneBoxes(tree).map((box) => box.pane.id)).toEqual(['chat-1', 'web-1'])
    expect(findNeighborPane(tree, 'chat-1', 'right')?.id).toBe('web-1')
    expect(findNeighborPane(activateTab(tree, 'term-1'), 'chat-1', 'right')?.id).toBe('term-1')
  })

  it('updates and swaps panes that live in a group', () => {
    const updated = updatePane(layout(), 'web-1', { ref: 'https://example.org/' })
    expect(findPane(updated, 'web-1')?.ref).toBe('https://example.org/')
    const swapped = swapPanes(layout(), 'chat-1', 'web-1')
    expect(findPane(swapped, 'web-1')?.kind).toBe('chat')
    expect(findPane(swapped, 'chat-1')?.kind).toBe('browser')
    expect(group(swapped).activeId).toBe('web-1')
  })
})
