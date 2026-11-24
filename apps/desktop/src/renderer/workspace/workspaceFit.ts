import { isSplit, isTabs, type LayoutNode } from './splitTree'

/**
 * Minimum number of CSS pixels one leaf needs. Mirrors `--pane-min-width` and
 * `--pane-min-height` in `apps/desktop/src/renderer/assistant/tokens.css`.
 */
export const PANE_MIN_WIDTH = 240
export const PANE_MIN_HEIGHT = 120

export type WorkspaceSize = {
  readonly width: number
  readonly height: number
}

export type PaneMinimums = {
  readonly width: number
  readonly height: number
}

/**
 * Smallest workspace box that can hold every leaf of the tree at its own
 * minimum. A row split adds widths and takes the tallest child; a column split
 * adds heights and takes the widest child. A tab group shows one tab at a time,
 * so it needs a single leaf.
 */
export function workspaceMinSize(
  tree: LayoutNode,
  minimums: PaneMinimums = { width: PANE_MIN_WIDTH, height: PANE_MIN_HEIGHT },
): WorkspaceSize {
  if (isTabs(tree)) return { width: minimums.width, height: minimums.height }
  if (!isSplit(tree)) return { width: minimums.width, height: minimums.height }
  if (tree.children.length === 0) return { width: 0, height: 0 }

  const children = tree.children.map((child) => workspaceMinSize(child, minimums))
  if (tree.direction === 'row') {
    return {
      width: children.reduce((total, child) => total + child.width, 0),
      height: Math.max(...children.map((child) => child.height)),
    }
  }
  return {
    width: Math.max(...children.map((child) => child.width)),
    height: children.reduce((total, child) => total + child.height, 0),
  }
}

/**
 * Whether the tree fits inside the measured workspace box. An unmeasured box
 * (zero or negative, which is what a detached or hidden node reports) counts as
 * fitting so the first paint stays a plain split instead of flashing the
 * single-pane fallback.
 */
export function workspaceFits(
  tree: LayoutNode,
  size: WorkspaceSize,
  minimums: PaneMinimums = { width: PANE_MIN_WIDTH, height: PANE_MIN_HEIGHT },
): boolean {
  if (!(size.width > 0 && size.height > 0)) return true
  const needed = workspaceMinSize(tree, minimums)
  return size.width >= needed.width && size.height >= needed.height
}
