/**
 * Pure split-tree operations for the M2 workspace (ADR 0010, spec 0013).
 * No layout library: row/column splits with fractional sizes, pane leaves.
 *
 * Layout persistence lives in main (`workspace-layout.json`); see shared/workspace-layout.
 * Extension points: browser / new pane kinds (#119), pop-out (#115).
 */

import {
  createDefaultTree,
  createDefaultWorkspaceLayout,
  isLayoutNode,
  isPane as sharedIsPane,
  isSplit as sharedIsSplit,
  parseWorkspaceLayoutDocument,
  type LayoutNode,
  type PaneKind,
  type PaneNode,
  type PaneRef,
  type SplitNode,
  type WorkspaceLayoutDocument,
  type WorkspaceLayoutDocumentV1,
} from '../../shared/workspace-layout'

export type { LayoutNode, PaneKind, PaneNode, PaneRef, SplitNode, WorkspaceLayoutDocumentV1 }

export type LayoutDocumentV1 = WorkspaceLayoutDocumentV1

export const isPane = sharedIsPane
export const isSplit = sharedIsSplit

const SIZE_EPSILON = 1e-9

let nextId = 0

/** Test helper: reset the id counter. */
export function resetPaneIds(start = 0): void {
  nextId = start
}

export function newPaneId(prefix = 'pane'): string {
  nextId += 1
  return `${prefix}-${nextId}`
}

export function createPane(
  kind: PaneKind,
  ref: PaneRef = null,
  id: string = newPaneId(),
): PaneNode {
  return { type: 'pane', id, kind, ref }
}

/** Default layout: one empty chat pane (fresh install looks like M1). */
export function createDefaultLayout(): PaneNode {
  return createPane('chat', null, newPaneId('chat'))
}

/** Every pane leaf, depth-first. */
export function listPanes(node: LayoutNode): PaneNode[] {
  if (isPane(node)) return [node]
  return node.children.flatMap(listPanes)
}

export function findPane(node: LayoutNode, id: string): PaneNode | null {
  if (isPane(node)) return node.id === id ? node : null
  for (const child of node.children) {
    const found = findPane(child, id)
    if (found) return found
  }
  return null
}

export function findNode(node: LayoutNode, id: string): LayoutNode | null {
  if (node.id === id) return node
  if (isPane(node)) return null
  for (const child of node.children) {
    const found = findNode(child, id)
    if (found) return found
  }
  return null
}

/** Pane that already shows this content ref (and optional kind). */
export function findPaneByRef(node: LayoutNode, ref: string, kind?: PaneKind): PaneNode | null {
  for (const pane of listPanes(node)) {
    if (pane.ref === ref && (kind === undefined || pane.kind === kind)) return pane
  }
  return null
}

function sum(sizes: readonly number[]): number {
  return sizes.reduce((total, size) => total + size, 0)
}

function normalizeSizes(sizes: readonly number[]): number[] {
  const total = sum(sizes)
  if (total <= SIZE_EPSILON) {
    const even = 1 / Math.max(1, sizes.length)
    return sizes.map(() => even)
  }
  return sizes.map((size) => size / total)
}

function replaceNode(root: LayoutNode, id: string, next: LayoutNode | null): LayoutNode | null {
  if (root.id === id) return next
  if (isPane(root)) return root

  const children: LayoutNode[] = []
  const sizes: number[] = []
  let changed = false

  for (let index = 0; index < root.children.length; index += 1) {
    const child = root.children[index]
    if (!child) continue
    const size = root.sizes[index] ?? 0
    const replaced = replaceNode(child, id, next)
    if (replaced === child) {
      children.push(child)
      sizes.push(size)
      continue
    }
    changed = true
    if (replaced === null) continue
    // Collapse a split that would be left with a single child.
    if (isSplit(replaced) && replaced.children.length === 1 && replaced.children[0]) {
      children.push(replaced.children[0])
      sizes.push(size)
    } else {
      children.push(replaced)
      sizes.push(size)
    }
  }

  if (!changed) return root
  if (children.length === 0) return null
  if (children.length === 1) return children[0] ?? null
  return { ...root, children, sizes: normalizeSizes(sizes) }
}

/**
 * Split `paneId` by inserting `incoming` on `side` along `direction`.
 * The existing pane and the new one each get half of the previous size.
 */
export function splitPane(
  root: LayoutNode,
  paneId: string,
  direction: 'row' | 'column',
  incoming: PaneNode,
  side: 'before' | 'after' = 'after',
): LayoutNode {
  const target = findPane(root, paneId)
  if (!target) return root
  if (findPane(root, incoming.id)) {
    throw new Error(`Pane id already in tree: ${incoming.id}`)
  }

  const splitId = newPaneId('split')
  const apply = (node: LayoutNode): LayoutNode => {
    if (isPane(node)) {
      if (node.id !== paneId) return node
      const children = side === 'before' ? [incoming, node] : [node, incoming]
      return { type: 'split', id: splitId, direction, children, sizes: [0.5, 0.5] }
    }
    // Prefer joining an existing split in the same direction that already holds the pane.
    const index = node.children.findIndex((child) => isPane(child) && child.id === paneId)
    if (index >= 0 && node.direction === direction) {
      const pane = node.children[index]
      if (!pane || !isPane(pane)) return node
      const children = [...node.children]
      const sizes = [...node.sizes]
      const share = (sizes[index] ?? 0) / 2
      sizes[index] = share
      if (side === 'before') {
        children.splice(index, 0, incoming)
        sizes.splice(index, 0, share)
      } else {
        children.splice(index + 1, 0, incoming)
        sizes.splice(index + 1, 0, share)
      }
      return { ...node, children, sizes: normalizeSizes(sizes) }
    }
    return { ...node, children: node.children.map(apply) }
  }

  return apply(root)
}

/** Remove a pane. Never leaves an empty tree: falls back to a fresh chat pane. */
export function closePane(root: LayoutNode, paneId: string): LayoutNode {
  if (isPane(root) && root.id === paneId) return createDefaultLayout()
  const next = replaceNode(root, paneId, null)
  return next ?? createDefaultLayout()
}

/** Update a pane's kind/ref in place. */
export function updatePane(
  root: LayoutNode,
  paneId: string,
  patch: Partial<Pick<PaneNode, 'kind' | 'ref'>>,
): LayoutNode {
  const apply = (node: LayoutNode): LayoutNode => {
    if (isPane(node)) {
      return node.id === paneId ? { ...node, ...patch } : node
    }
    return { ...node, children: node.children.map(apply) }
  }
  return apply(root)
}

/**
 * Set child size fractions on a split. Values are clamped and renormalized so
 * they stay positive and sum to 1.
 */
export function resizeSplit(
  root: LayoutNode,
  splitId: string,
  sizes: readonly number[],
): LayoutNode {
  const apply = (node: LayoutNode): LayoutNode => {
    if (isPane(node)) return node
    if (node.id !== splitId) return { ...node, children: node.children.map(apply) }
    if (sizes.length !== node.children.length) return node
    const positive = sizes.map((size) => Math.max(SIZE_EPSILON, size))
    return { ...node, sizes: normalizeSizes(positive) }
  }
  return apply(root)
}

/** Double-click: equal sizes across the split's children. */
export function evenSplit(root: LayoutNode, splitId: string): LayoutNode {
  const node = findNode(root, splitId)
  if (!node || !isSplit(node)) return root
  const even = 1 / node.children.length
  return resizeSplit(
    root,
    splitId,
    node.children.map(() => even),
  )
}

/**
 * Nudge the boundary after `index` by `delta` (positive grows the left/top child).
 * Used by arrow keys (spec: 2% of the parent).
 */
export function nudgeSplit(
  root: LayoutNode,
  splitId: string,
  index: number,
  delta: number,
): LayoutNode {
  const node = findNode(root, splitId)
  if (!node || !isSplit(node)) return root
  if (index < 0 || index >= node.children.length - 1) return root
  const sizes = [...node.sizes]
  const left = sizes[index] ?? 0
  const right = sizes[index + 1] ?? 0
  const pair = left + right
  const min = Math.min(0.05, pair / 2)
  const nextLeft = Math.min(pair - min, Math.max(min, left + delta * pair))
  sizes[index] = nextLeft
  sizes[index + 1] = pair - nextLeft
  return resizeSplit(root, splitId, sizes)
}

/** Swap two panes by id (keyboard move extension point for #120). */
export function swapPanes(root: LayoutNode, aId: string, bId: string): LayoutNode {
  const a = findPane(root, aId)
  const b = findPane(root, bId)
  if (!a || !b || aId === bId) return root
  const apply = (node: LayoutNode): LayoutNode => {
    if (isPane(node)) {
      if (node.id === aId) return { ...b, id: aId }
      if (node.id === bId) return { ...a, id: bId }
      return node
    }
    return { ...node, children: node.children.map(apply) }
  }
  return apply(root)
}

export function serializeLayout(
  tree: LayoutNode,
  focusedPaneId: string | null,
  maximizedPaneId: string | null,
): WorkspaceLayoutDocument {
  return {
    ...createDefaultWorkspaceLayout(tree),
    focusedPaneId,
    maximizedPaneId,
  }
}

export function parseLayoutDocument(raw: unknown): WorkspaceLayoutDocument | null {
  const parsed = parseWorkspaceLayoutDocument(raw)
  if ('error' in parsed) return null
  return parsed
}

export { createDefaultTree, isLayoutNode, createDefaultWorkspaceLayout }
