import { useSyncExternalStore } from 'react'
import { clampBrowserZoom } from '../../shared/browser'
import { normalizeAddress } from '../../shared/browser-address'
import { parseSessionKey, type SessionKey } from '../../shared/runs'
import { destroyGuest, transferGuests } from '../browser/guestRegistry'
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
  resizeSplit,
  splitPane,
  swapPanes,
  updatePane,
  type LayoutNode,
  type PaneDirection,
  type PaneKind,
  type PaneNode,
} from './splitTree'

/**
 * In-memory workspace layout for the main window.
 * Persist/restore (#116) and pop-out windows plug in here later:
 * main will own `workspace-layout.json` and renderers will push debounced patches.
 */

export type WorkspaceState = {
  readonly tree: LayoutNode
  readonly focusedPaneId: string
  readonly maximizedPaneId: string | null
  /** Reserved for pop-out windows: pane ids currently shown in their own windows. */
  readonly poppedOutPaneIds: readonly string[]
}

type Listener = () => void

const listeners = new Set<Listener>()

function defaultState(): WorkspaceState {
  const tree = createDefaultLayout()
  return {
    tree,
    focusedPaneId: tree.id,
    maximizedPaneId: null,
    poppedOutPaneIds: [],
  }
}

let state: WorkspaceState = defaultState()

/** In-memory zoom factors per pane id (0.5–3). Persistence lands with #116. */
let paneZooms: Record<string, number> = {}

function emit(): void {
  for (const listener of listeners) listener()
}

function setState(next: WorkspaceState): void {
  state = next
  emit()
}

function ensureFocus(tree: LayoutNode, preferred: string | null): string {
  if (preferred && findPane(tree, preferred)) return preferred
  return listPanes(tree)[0]?.id ?? createDefaultLayout().id
}

function neighborPreference(tree: LayoutNode, paneId: string): string | null {
  return (
    findNeighborPane(tree, paneId, 'right')?.id ??
    findNeighborPane(tree, paneId, 'left')?.id ??
    findNeighborPane(tree, paneId, 'down')?.id ??
    findNeighborPane(tree, paneId, 'up')?.id ??
    null
  )
}

export function getWorkspaceState(): WorkspaceState {
  return state
}

export function resetWorkspaceState(): void {
  state = defaultState()
  paneZooms = {}
  emit()
}

export function getPaneZoom(paneId: string): number {
  return paneZooms[paneId] ?? 1
}

export function setPaneZoom(paneId: string, factor: number): void {
  paneZooms = { ...paneZooms, [paneId]: clampBrowserZoom(factor) }
}

export function subscribeWorkspace(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useWorkspaceState(): WorkspaceState {
  return useSyncExternalStore(subscribeWorkspace, getWorkspaceState, getWorkspaceState)
}

export function focusPane(paneId: string): void {
  if (!findPane(state.tree, paneId)) return
  if (state.focusedPaneId === paneId && state.maximizedPaneId === null) return
  setState({
    ...state,
    focusedPaneId: paneId,
    // When one pane fills the workspace, focus keys still reach others (spec 0013).
    maximizedPaneId:
      state.maximizedPaneId && findPane(state.tree, paneId) ? paneId : state.maximizedPaneId,
  })
}

export function setMaximizedPane(paneId: string | null): void {
  if (paneId && !findPane(state.tree, paneId)) return
  setState({
    ...state,
    maximizedPaneId: paneId,
    focusedPaneId: paneId ?? state.focusedPaneId,
  })
}

export function toggleMaximize(paneId: string): void {
  setMaximizedPane(state.maximizedPaneId === paneId ? null : paneId)
}

export function resizeWorkspaceSplit(splitId: string, sizes: readonly number[]): void {
  const tree = resizeSplit(state.tree, splitId, sizes)
  if (tree === state.tree) return
  setState({ ...state, tree })
}

export function evenWorkspaceSplit(splitId: string): void {
  const tree = evenSplit(state.tree, splitId)
  if (tree === state.tree) return
  setState({ ...state, tree })
}

export function nudgeWorkspaceSplit(splitId: string, index: number, delta: number): void {
  const tree = nudgeSplit(state.tree, splitId, index, delta)
  if (tree === state.tree) return
  setState({ ...state, tree })
}

/**
 * Open a terminal or run in a pane.
 * Focuses an existing pane that already shows it; otherwise splits the focused pane to the right.
 */
export function openSessionInPane(key: SessionKey): void {
  const parsed = parseSessionKey(key)
  if (!parsed) return
  const kind: PaneKind = parsed.kind === 'term' ? 'terminal' : 'run'
  const existing = findPaneByRef(state.tree, key, kind)
  if (existing) {
    setState({
      ...state,
      focusedPaneId: existing.id,
      maximizedPaneId: state.maximizedPaneId === existing.id ? existing.id : state.maximizedPaneId,
    })
    return
  }

  const focused = findPane(state.tree, state.focusedPaneId)
  const focusId = focused?.id ?? listPanes(state.tree)[0]?.id
  if (!focusId) return

  // Empty "new" pane or empty chat can be filled instead of splitting.
  if (focused && (focused.kind === 'new' || (focused.kind === kind && focused.ref === null))) {
    const tree = updatePane(state.tree, focusId, { kind, ref: key })
    setState({ ...state, tree, focusedPaneId: focusId, maximizedPaneId: null })
    return
  }

  const incoming = createPane(kind, key)
  const tree = splitPane(state.tree, focusId, 'row', incoming, 'after')
  setState({
    ...state,
    tree,
    focusedPaneId: incoming.id,
    maximizedPaneId: null,
  })
}

function resolveOpenUrl(raw: string): string | null {
  const result = normalizeAddress(raw)
  if (result.kind === 'refuse') return null
  return result.url
}

/**
 * Open a URL in a browser pane (spec 0013).
 * Focuses a pane that already shows it; fills a focused empty browser/`new` pane;
 * otherwise uses the focused browser pane, or splits to the right.
 * `fromPaneId` (guest window.open) always splits that pane to the right.
 */
export function openUrlInPane(raw: string, opts?: { fromPaneId?: string }): void {
  const url = resolveOpenUrl(raw)
  if (!url) return

  const existing = findPaneByRef(state.tree, url, 'browser')
  if (existing && !opts?.fromPaneId) {
    setState({
      ...state,
      focusedPaneId: existing.id,
      maximizedPaneId: state.maximizedPaneId === existing.id ? existing.id : state.maximizedPaneId,
    })
    return
  }

  if (opts?.fromPaneId && findPane(state.tree, opts.fromPaneId)) {
    const incoming = createPane('browser', url)
    const tree = splitPane(state.tree, opts.fromPaneId, 'row', incoming, 'after')
    setState({
      ...state,
      tree,
      focusedPaneId: incoming.id,
      maximizedPaneId: null,
    })
    return
  }

  const focused = findPane(state.tree, state.focusedPaneId)
  const focusId = focused?.id ?? listPanes(state.tree)[0]?.id
  if (!focusId) return

  if (
    focused &&
    (focused.kind === 'new' ||
      (focused.kind === 'browser' && (focused.ref === null || focused.ref === '')))
  ) {
    const tree = updatePane(state.tree, focusId, { kind: 'browser', ref: url })
    setState({ ...state, tree, focusedPaneId: focusId, maximizedPaneId: null })
    return
  }

  if (focused?.kind === 'browser') {
    const tree = updatePane(state.tree, focusId, { ref: url })
    setState({ ...state, tree, focusedPaneId: focusId, maximizedPaneId: null })
    return
  }

  const browser =
    listPanes(state.tree).find(
      (pane) => pane.kind === 'browser' && pane.id === state.focusedPaneId,
    ) ?? listPanes(state.tree).find((pane) => pane.kind === 'browser')
  if (browser) {
    const tree = updatePane(state.tree, browser.id, { ref: url })
    setState({
      ...state,
      tree,
      focusedPaneId: browser.id,
      maximizedPaneId: null,
    })
    return
  }

  const incoming = createPane('browser', url)
  const tree = splitPane(state.tree, focusId, 'row', incoming, 'after')
  setState({
    ...state,
    tree,
    focusedPaneId: incoming.id,
    maximizedPaneId: null,
  })
}

/** Turn a new-pane picker into an empty browser (address focused). */
export function fillNewPaneAsBrowser(paneId: string): void {
  const pane = findPane(state.tree, paneId)
  if (!pane || pane.kind !== 'new') return
  const tree = updatePane(state.tree, paneId, { kind: 'browser', ref: null })
  setState({ ...state, tree, focusedPaneId: paneId, maximizedPaneId: null })
}

/** Turn a new-pane picker into an empty chat pane. */
export function fillNewPaneAsChat(paneId: string): void {
  const pane = findPane(state.tree, paneId)
  if (!pane || pane.kind !== 'new') return
  const tree = updatePane(state.tree, paneId, { kind: 'chat', ref: null })
  setState({ ...state, tree, focusedPaneId: paneId, maximizedPaneId: null })
}

/** Keep the browser pane's `ref` in sync with the loaded URL. */
export function updateBrowserPaneUrl(paneId: string, url: string): void {
  const pane = findPane(state.tree, paneId)
  if (!pane || pane.kind !== 'browser') return
  if (pane.ref === url) return
  const tree = updatePane(state.tree, paneId, { ref: url })
  setState({ ...state, tree })
}

/** Close a pane. Terminals ask for confirm in the UI before calling this with endShell. */
export function closeWorkspacePane(paneId: string): void {
  const pane = findPane(state.tree, paneId)
  if (pane?.kind === 'browser') destroyGuest(paneId)
  if (paneId in paneZooms) {
    const restZooms: Record<string, number> = {}
    for (const [id, value] of Object.entries(paneZooms)) {
      if (id !== paneId) restZooms[id] = value
    }
    paneZooms = restZooms
  }
  const fallback =
    state.focusedPaneId === paneId ? neighborPreference(state.tree, paneId) : state.focusedPaneId
  const tree = closePane(state.tree, paneId)
  const focusedPaneId = ensureFocus(tree, fallback)
  setState({
    tree,
    focusedPaneId,
    maximizedPaneId:
      state.maximizedPaneId && findPane(tree, state.maximizedPaneId) ? state.maximizedPaneId : null,
    poppedOutPaneIds: state.poppedOutPaneIds.filter((id) => id !== paneId),
  })
}

/** Fill the focused (or last focused) chat pane when the sidebar opens a conversation. */
export function bindChatPane(sessionKey: string | null): void {
  const panes = listPanes(state.tree).filter((pane) => pane.kind === 'chat')
  const focused = findPane(state.tree, state.focusedPaneId)
  const target =
    focused?.kind === 'chat'
      ? focused
      : (panes.find((pane) => pane.id === state.focusedPaneId) ?? panes.at(-1) ?? null)
  if (!target) {
    const chat = createPane('chat', sessionKey)
    const focus = findPane(state.tree, state.focusedPaneId)
    if (!focus) {
      setState({ ...state, tree: chat, focusedPaneId: chat.id })
      return
    }
    const tree = splitPane(state.tree, focus.id, 'row', chat, 'before')
    setState({ ...state, tree, focusedPaneId: chat.id })
    return
  }
  if (target.ref === sessionKey) {
    if (state.focusedPaneId !== target.id) {
      setState({ ...state, focusedPaneId: target.id })
    }
    return
  }
  const tree = updatePane(state.tree, target.id, { ref: sessionKey })
  setState({ ...state, tree, focusedPaneId: target.id })
}

export function focusedChatPane(tree: LayoutNode, focusedPaneId: string): PaneNode | null {
  const focused = findPane(tree, focusedPaneId)
  if (focused?.kind === 'chat') return focused
  return listPanes(tree).find((pane) => pane.kind === 'chat') ?? null
}

/** Split the focused pane; inserts a New pane picker on the given side. */
export function splitFocusedPane(direction: 'row' | 'column'): string | null {
  const focus = findPane(state.tree, state.focusedPaneId)
  if (!focus) return null
  const incoming = createPane('new', null)
  const tree = splitPane(state.tree, focus.id, direction, incoming, 'after')
  setState({
    ...state,
    tree,
    focusedPaneId: incoming.id,
    maximizedPaneId: null,
  })
  return incoming.id
}

/** Move focus to the spatial neighbor, if any. */
export function focusNeighborPane(direction: PaneDirection): string | null {
  const neighbor = findNeighborPane(state.tree, state.focusedPaneId, direction)
  if (!neighbor) return null
  focusPane(neighbor.id)
  return neighbor.id
}

/**
 * Swap the focused pane with its neighbor (spec: keyboard move).
 * Focus follows the moved content to the neighbor slot.
 * Browser guests transfer with the content so the page does not reload.
 */
export function moveFocusedPane(direction: PaneDirection): string | null {
  const focusId = state.focusedPaneId
  const neighbor = findNeighborPane(state.tree, focusId, direction)
  if (!neighbor) return null
  transferGuests(focusId, neighbor.id)
  const zoomA = paneZooms[focusId]
  const zoomB = paneZooms[neighbor.id]
  const nextZooms: Record<string, number> = {}
  for (const [id, value] of Object.entries(paneZooms)) {
    if (id !== focusId && id !== neighbor.id) nextZooms[id] = value
  }
  if (zoomB !== undefined) nextZooms[focusId] = zoomB
  if (zoomA !== undefined) nextZooms[neighbor.id] = zoomA
  paneZooms = nextZooms
  const tree = swapPanes(state.tree, focusId, neighbor.id)
  const nextFocus = neighbor.id
  setState({
    ...state,
    tree,
    focusedPaneId: nextFocus,
    maximizedPaneId:
      state.maximizedPaneId === focusId
        ? nextFocus
        : state.maximizedPaneId === neighbor.id
          ? focusId
          : state.maximizedPaneId,
  })
  return nextFocus
}

/** Toggle maximize on the focused pane. */
export function toggleMaximizeFocused(): void {
  toggleMaximize(state.focusedPaneId)
}

/** Pop-out is a separate issue; kept as a no-op hook for the header button. */
export function requestPopOut(paneId: string): void {
  void paneId
}

/**
 * Keyboard close for terminal panes that need a confirm dialog.
 * Pane bodies subscribe and call their normal onClose when the id matches.
 */
let closeRequestId: string | null = null
const closeRequestListeners = new Set<Listener>()

export function requestClosePane(paneId: string): void {
  closeRequestId = paneId
  for (const listener of closeRequestListeners) listener()
}

export function subscribeCloseRequest(listener: Listener): () => void {
  closeRequestListeners.add(listener)
  return () => {
    closeRequestListeners.delete(listener)
  }
}

export function consumeCloseRequest(paneId: string): boolean {
  if (closeRequestId !== paneId) return false
  closeRequestId = null
  return true
}
