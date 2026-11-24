import { describe, expect, it } from 'vitest'
import { createPane, createTabGroup, type LayoutNode, type PaneNode } from './splitTree'
import { PANE_MIN_HEIGHT, PANE_MIN_WIDTH, workspaceFits, workspaceMinSize } from './workspaceFit'

const pane = (id: string): PaneNode => createPane('chat', null, id)

const rowSplit = (id: string, children: LayoutNode[], sizes: number[]) => ({
  type: 'split' as const,
  id,
  direction: 'row' as const,
  children,
  sizes,
})

const columnSplit = (id: string, children: LayoutNode[], sizes: number[]) => ({
  type: 'split' as const,
  id,
  direction: 'column' as const,
  children,
  sizes,
})

describe('workspaceMinSize', () => {
  it('needs one pane minimum for a single pane', () => {
    expect(workspaceMinSize(pane('a'))).toEqual({ width: 240, height: 120 })
  })

  it('adds widths for a row split and keeps the tallest child', () => {
    const tree = rowSplit('s', [pane('a'), pane('b')], [0.5, 0.5])
    expect(workspaceMinSize(tree)).toEqual({ width: 480, height: 120 })
  })

  it('adds heights for a column split and keeps the widest child', () => {
    const tree = columnSplit('s', [pane('a'), pane('b')], [0.5, 0.5])
    expect(workspaceMinSize(tree)).toEqual({ width: 240, height: 240 })
  })

  it('insets a nested split inside its siblings', () => {
    const tree = rowSplit(
      'outer',
      [pane('a'), columnSplit('inner', [pane('b'), pane('c')], [0.5, 0.5])],
      [0.5, 0.5],
    )
    expect(workspaceMinSize(tree)).toEqual({ width: 480, height: 240 })
  })

  it('counts a tab group as one leaf', () => {
    const group = createTabGroup([pane('a'), pane('b')], 'a', 'tabs-1')
    expect(workspaceMinSize(group)).toEqual({ width: PANE_MIN_WIDTH, height: PANE_MIN_HEIGHT })
  })
})

describe('workspaceFits', () => {
  const split = rowSplit('s', [pane('a'), pane('b')], [0.5, 0.5])

  it('fits a single pane in the narrow workspace left of the rails', () => {
    expect(workspaceFits(pane('a'), { width: 256, height: 348 })).toBe(true)
  })

  it('rejects a two-pane row that cannot hold two minimums', () => {
    expect(workspaceFits(split, { width: 256, height: 348 })).toBe(false)
  })

  it('accepts the same split at a laptop width', () => {
    expect(workspaceFits(split, { width: 1280, height: 800 })).toBe(true)
  })

  it('rejects a two-row column that cannot hold two minimum heights', () => {
    const tree = columnSplit('s', [pane('a'), pane('b')], [0.5, 0.5])
    expect(workspaceFits(tree, { width: 1280, height: 200 })).toBe(false)
    expect(workspaceFits(tree, { width: 1280, height: 240 })).toBe(true)
  })

  it('treats an unmeasured workspace as fitting', () => {
    expect(workspaceFits(split, { width: 0, height: 0 })).toBe(true)
    expect(workspaceFits(split, { width: -1, height: 300 })).toBe(true)
    expect(workspaceFits(split, { width: 300, height: 0 })).toBe(true)
  })

  it('honours a caller supplied minimum', () => {
    expect(workspaceFits(split, { width: 200, height: 200 }, { width: 100, height: 100 })).toBe(
      true,
    )
  })
})
