/**
 * Versioned workspace layout document (ADR 0010, spec 0013).
 * Main owns `workspace-layout.json`; renderers send tree patches over IPC.
 */

export const WORKSPACE_LAYOUT_VERSION = 1 as const

export const WORKSPACE_LAYOUT_CHANNELS = {
  get: 'workspace-layout:get',
  set: 'workspace-layout:set',
} as const

export type PaneKind = 'chat' | 'terminal' | 'run' | 'browser' | 'new'

export type PaneRef = string | null

export type PaneNode = {
  readonly type: 'pane'
  readonly id: string
  readonly kind: PaneKind
  /** Session key, terminal/run key, URL, or null for an empty chat / new picker. */
  readonly ref: PaneRef
}

export type SplitNode = {
  readonly type: 'split'
  readonly id: string
  readonly direction: 'row' | 'column'
  readonly children: readonly LayoutNode[]
  /** Fractions of the parent; always the same length as children and sum to 1. */
  readonly sizes: readonly number[]
}

export type LayoutNode = PaneNode | SplitNode

export type WindowBounds = {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export type PoppedOutWindowV1 = {
  readonly id: string
  readonly pane: PaneNode
  readonly bounds: WindowBounds
  readonly displayId: number | null
}

/** Persisted shape. Popped-out windows are included from v1 (ADR 0010). */
export type WorkspaceLayoutDocumentV1 = {
  readonly version: 1
  readonly tree: LayoutNode
  readonly focusedPaneId: string | null
  readonly maximizedPaneId: string | null
  readonly mainWindow: {
    readonly bounds: WindowBounds
    readonly isMaximized: boolean
    readonly displayId: number | null
  } | null
  readonly poppedOut: readonly PoppedOutWindowV1[]
  /** Per-pane zoom for browser panes (50–300). Empty until #119. */
  readonly paneZooms: Readonly<Record<string, number>>
}

export type WorkspaceLayoutDocument = WorkspaceLayoutDocumentV1

export type WorkspaceLayoutLoadNotice =
  | { readonly kind: 'invalid'; readonly detail: string }
  | { readonly kind: 'newer'; readonly version: number }
  | { readonly kind: 'migrated'; readonly fromVersion: number }

export type WorkspaceLayoutGetResult = {
  readonly document: WorkspaceLayoutDocument
  readonly notice: WorkspaceLayoutLoadNotice | null
}

/** Renderer → main patch: tree state. Main merges window bounds it already tracks. */
export type WorkspaceLayoutPatch = {
  readonly tree: LayoutNode
  readonly focusedPaneId: string | null
  readonly maximizedPaneId: string | null
  readonly poppedOut: readonly PoppedOutWindowV1[]
  readonly paneZooms: Readonly<Record<string, number>>
}

export type WorkspaceLayoutApi = {
  get(): Promise<WorkspaceLayoutGetResult>
  set(patch: WorkspaceLayoutPatch): Promise<WorkspaceLayoutDocument>
}

const PANE_KINDS = new Set<string>(['chat', 'terminal', 'run', 'browser', 'new'])
const SIZE_EPSILON = 1e-6

function sum(sizes: readonly number[]): number {
  return sizes.reduce((total, size) => total + size, 0)
}

export function isPane(node: LayoutNode): node is PaneNode {
  return node.type === 'pane'
}

export function isSplit(node: LayoutNode): node is SplitNode {
  return node.type === 'split'
}

export function isLayoutNode(value: unknown): value is LayoutNode {
  if (!value || typeof value !== 'object') return false
  const node = value as Partial<LayoutNode>
  if (node.type === 'pane') {
    return (
      typeof node.id === 'string' &&
      node.id.length > 0 &&
      typeof node.kind === 'string' &&
      PANE_KINDS.has(node.kind) &&
      (node.ref === null || typeof node.ref === 'string')
    )
  }
  if (node.type === 'split') {
    return (
      typeof node.id === 'string' &&
      node.id.length > 0 &&
      (node.direction === 'row' || node.direction === 'column') &&
      Array.isArray(node.children) &&
      Array.isArray(node.sizes) &&
      node.children.length === node.sizes.length &&
      node.children.length >= 2 &&
      node.children.every(isLayoutNode) &&
      node.sizes.every((size) => typeof size === 'number' && Number.isFinite(size) && size > 0) &&
      Math.abs(sum(node.sizes) - 1) < SIZE_EPSILON
    )
  }
  return false
}

function isWindowBounds(value: unknown): value is WindowBounds {
  if (!value || typeof value !== 'object') return false
  const bounds = value as Partial<WindowBounds>
  return (
    typeof bounds.x === 'number' &&
    Number.isFinite(bounds.x) &&
    typeof bounds.y === 'number' &&
    Number.isFinite(bounds.y) &&
    typeof bounds.width === 'number' &&
    Number.isFinite(bounds.width) &&
    bounds.width >= 1 &&
    typeof bounds.height === 'number' &&
    Number.isFinite(bounds.height) &&
    bounds.height >= 1
  )
}

function parsePaneZooms(raw: unknown): Record<string, number> | null {
  if (raw === undefined) return {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const zooms: Record<string, number> = {}
  for (const [paneId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof paneId !== 'string' || paneId.length === 0) return null
    if (typeof value !== 'number' || !Number.isFinite(value)) return null
    if (value < 50 || value > 300) return null
    zooms[paneId] = Math.round(value)
  }
  return zooms
}

function parsePoppedOut(raw: unknown): PoppedOutWindowV1[] | null {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) return null
  const list: PoppedOutWindowV1[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') return null
    const item = entry as Partial<PoppedOutWindowV1>
    if (typeof item.id !== 'string' || item.id.length === 0) return null
    if (!item.pane || !isLayoutNode(item.pane) || item.pane.type !== 'pane') return null
    if (!isWindowBounds(item.bounds)) return null
    if (
      item.displayId !== null &&
      item.displayId !== undefined &&
      (typeof item.displayId !== 'number' || !Number.isFinite(item.displayId))
    ) {
      return null
    }
    list.push({
      id: item.id,
      pane: item.pane,
      bounds: item.bounds,
      displayId: item.displayId ?? null,
    })
  }
  return list
}

function parseMainWindow(raw: unknown): WorkspaceLayoutDocumentV1['mainWindow'] | null | undefined {
  if (raw === undefined) return null
  if (raw === null) return null
  if (!raw || typeof raw !== 'object') return undefined
  const window = raw as {
    bounds?: unknown
    isMaximized?: unknown
    displayId?: unknown
  }
  if (!isWindowBounds(window.bounds)) return undefined
  if (window.isMaximized !== undefined && typeof window.isMaximized !== 'boolean') return undefined
  if (
    window.displayId !== undefined &&
    window.displayId !== null &&
    (typeof window.displayId !== 'number' || !Number.isFinite(window.displayId))
  ) {
    return undefined
  }
  return {
    bounds: window.bounds,
    isMaximized: window.isMaximized === true,
    displayId: typeof window.displayId === 'number' ? window.displayId : null,
  }
}

/** Default layout: one empty chat pane (fresh install looks like M1). */
export function createDefaultTree(paneId = 'chat-1'): PaneNode {
  return { type: 'pane', id: paneId, kind: 'chat', ref: null }
}

export function createDefaultWorkspaceLayout(
  tree: LayoutNode = createDefaultTree(),
): WorkspaceLayoutDocument {
  const focused = tree.type === 'pane' ? tree.id : firstPaneId(tree)
  return {
    version: WORKSPACE_LAYOUT_VERSION,
    tree,
    focusedPaneId: focused,
    maximizedPaneId: null,
    mainWindow: null,
    poppedOut: [],
    paneZooms: {},
  }
}

function firstPaneId(node: LayoutNode): string {
  if (node.type === 'pane') return node.id
  for (const child of node.children) {
    const id = firstPaneId(child)
    if (id) return id
  }
  return 'chat-1'
}

export function listPaneIds(node: LayoutNode): string[] {
  if (node.type === 'pane') return [node.id]
  return node.children.flatMap(listPaneIds)
}

/**
 * Parse a versioned document. Returns an error string on failure.
 * Unknown newer versions are reported separately so the store can keep the file.
 */
export function parseWorkspaceLayoutDocument(
  raw: unknown,
): WorkspaceLayoutDocument | { error: string; newerVersion?: number } {
  if (raw === undefined) return createDefaultWorkspaceLayout()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'not an object' }
  }
  const doc = raw as { version?: unknown }
  if (typeof doc.version !== 'number' || !Number.isInteger(doc.version)) {
    return { error: 'missing version' }
  }
  if (doc.version > WORKSPACE_LAYOUT_VERSION) {
    return { error: `newer version ${doc.version}`, newerVersion: doc.version }
  }
  if (doc.version < 1) return { error: `unknown version ${doc.version}` }

  // v1 is the first persisted shape. Future versions migrate here from every older one.
  if (doc.version === 1) {
    const v1 = raw as Partial<WorkspaceLayoutDocumentV1>
    if (!v1.tree || !isLayoutNode(v1.tree)) return { error: 'invalid tree' }
    const paneIds = new Set(listPaneIds(v1.tree))
    const focused =
      typeof v1.focusedPaneId === 'string' && paneIds.has(v1.focusedPaneId)
        ? v1.focusedPaneId
        : (paneIds.values().next().value ?? null)
    const maximized =
      typeof v1.maximizedPaneId === 'string' && paneIds.has(v1.maximizedPaneId)
        ? v1.maximizedPaneId
        : null
    const mainWindow = parseMainWindow(v1.mainWindow)
    if (mainWindow === undefined) return { error: 'invalid mainWindow' }
    const poppedOut = parsePoppedOut(v1.poppedOut)
    if (poppedOut === null) return { error: 'invalid poppedOut' }
    const paneZooms = parsePaneZooms(v1.paneZooms)
    if (paneZooms === null) return { error: 'invalid paneZooms' }
    return {
      version: 1,
      tree: v1.tree,
      focusedPaneId: focused,
      maximizedPaneId: maximized,
      mainWindow,
      poppedOut,
      paneZooms,
    }
  }

  return { error: `unmigrated version ${doc.version}` }
}

export function parseWorkspaceLayoutPatch(raw: unknown): WorkspaceLayoutPatch | string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'not an object'
  const patch = raw as Partial<WorkspaceLayoutPatch>
  if (!patch.tree || !isLayoutNode(patch.tree)) return 'invalid tree'
  const paneIds = new Set(listPaneIds(patch.tree))
  const focused =
    patch.focusedPaneId === null
      ? null
      : typeof patch.focusedPaneId === 'string' && paneIds.has(patch.focusedPaneId)
        ? patch.focusedPaneId
        : null
  const maximized =
    patch.maximizedPaneId === null || patch.maximizedPaneId === undefined
      ? null
      : typeof patch.maximizedPaneId === 'string' && paneIds.has(patch.maximizedPaneId)
        ? patch.maximizedPaneId
        : null
  const poppedOut = parsePoppedOut(patch.poppedOut ?? [])
  if (poppedOut === null) return 'invalid poppedOut'
  const paneZooms = parsePaneZooms(patch.paneZooms ?? {})
  if (paneZooms === null) return 'invalid paneZooms'
  return {
    tree: patch.tree,
    focusedPaneId: focused ?? paneIds.values().next().value ?? null,
    maximizedPaneId: maximized,
    poppedOut,
    paneZooms,
  }
}

export function describeLayoutNotice(notice: WorkspaceLayoutLoadNotice): string {
  switch (notice.kind) {
    case 'invalid':
      return `Workspace layout was reset (${notice.detail}).`
    case 'newer':
      return `Workspace layout was reset (saved by a newer Maru, version ${notice.version}).`
    case 'migrated':
      return `Workspace layout was upgraded from version ${notice.fromVersion}.`
  }
}
