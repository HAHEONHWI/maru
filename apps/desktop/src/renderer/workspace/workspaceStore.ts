import { useSyncExternalStore } from 'react'
import { parseSessionKey, type SessionKey } from '../../shared/runs'
import {
  closePane,
  createDefaultLayout,
  createPane,
  evenSplit,
  findPane,
  findPaneByRef,
  listPanes,
  nudgeSplit,
  resizeSplit,
  splitPane,
  updatePane,
  type LayoutNode,
  type PaneKind,
  type PaneNode,
} from './splitTree'

/**
 * In-memory workspace layout for the main window.
 * Persist/restore (#116) and pop-out windows (#115) plug in here later:
 * main will own `workspace-layout.json` and renderers will push debounced patches.
 */

export type WorkspaceState = {
  readonly tree: LayoutNode
  readonly focusedPaneId: string
  readonly maximizedPaneId: string | null
  /** Reserved for #115: pane ids currently shown in their own windows. */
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

export function getWorkspaceState(): WorkspaceState {
  return state
}

export function resetWorkspaceState(): void {
  state = defaultState()
  emit()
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
  if (state.focusedPaneId === paneId) return
  setState({ ...state, focusedPaneId: paneId })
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

/** Close a pane. Terminals ask for confirm in the UI before calling this with endShell. */
export function closeWorkspacePane(paneId: string): void {
  const tree = closePane(state.tree, paneId)
  const focusedPaneId = ensureFocus(
    tree,
    state.focusedPaneId === paneId ? null : state.focusedPaneId,
  )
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

/** #115 extension point: pop the pane out (no-op until implemented). */
export function requestPopOut(paneId: string): void {
  void paneId
  // Pop-out windows land in #115.
}

/** #120 extension point: keyboard pane moves. */
export function requestMovePane(paneId: string, direction: 'left' | 'right' | 'up' | 'down'): void {
  void paneId
  void direction
  // Keyboard move lands in #120.
}
