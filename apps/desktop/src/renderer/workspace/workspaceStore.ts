import { useSyncExternalStore } from 'react'
import { parseSessionKey, type SessionKey } from '../../shared/runs'
import {
  describeLayoutNotice,
  type WorkspaceLayoutApi,
  type WorkspaceLayoutDocument,
  type WorkspaceLayoutLoadNotice,
  type WorkspaceLayoutPatch,
} from '../../shared/workspace-layout'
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
 * Main owns `workspace-layout.json`; this store hydrates once and pushes
 * debounced patches over the typed preload bridge (ADR 0010).
 */

export type WorkspaceState = {
  readonly tree: LayoutNode
  readonly focusedPaneId: string
  readonly maximizedPaneId: string | null
  /** Reserved for #115: pane ids currently shown in their own windows. */
  readonly poppedOutPaneIds: readonly string[]
  readonly hydrated: boolean
  readonly loadNotice: string | null
}

type Listener = () => void

const listeners = new Set<Listener>()
const SAVE_DEBOUNCE_MS = 300

function defaultState(): WorkspaceState {
  const tree = createDefaultLayout()
  return {
    tree,
    focusedPaneId: tree.id,
    maximizedPaneId: null,
    poppedOutPaneIds: [],
    hydrated: false,
    loadNotice: null,
  }
}

let state: WorkspaceState = defaultState()
let persistApi: WorkspaceLayoutApi | null = null
let saveTimer: ReturnType<typeof setTimeout> | null = null
let saveChain: Promise<unknown> = Promise.resolve()
let paneZooms: Record<string, number> = {}

function emit(): void {
  for (const listener of listeners) listener()
}

function setState(next: WorkspaceState): void {
  state = next
  emit()
  scheduleSave()
}

function ensureFocus(tree: LayoutNode, preferred: string | null): string {
  if (preferred && findPane(tree, preferred)) return preferred
  return listPanes(tree)[0]?.id ?? createDefaultLayout().id
}

function toPatch(current: WorkspaceState): WorkspaceLayoutPatch {
  return {
    tree: current.tree,
    focusedPaneId: current.focusedPaneId,
    maximizedPaneId: current.maximizedPaneId,
    poppedOut: [],
    paneZooms,
  }
}

function scheduleSave(): void {
  if (!persistApi || !state.hydrated) return
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    saveTimer = null
    void flushWorkspaceLayout()
  }, SAVE_DEBOUNCE_MS)
}

export function getWorkspaceState(): WorkspaceState {
  return state
}

export function resetWorkspaceState(): void {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = null
  persistApi = null
  paneZooms = {}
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

export function hydrateWorkspace(document: WorkspaceLayoutDocument, notice: string | null): void {
  const focusedPaneId = ensureFocus(document.tree, document.focusedPaneId)
  paneZooms = { ...document.paneZooms }
  state = {
    tree: document.tree,
    focusedPaneId,
    maximizedPaneId:
      document.maximizedPaneId && findPane(document.tree, document.maximizedPaneId)
        ? document.maximizedPaneId
        : null,
    poppedOutPaneIds: document.poppedOut.map((entry) => entry.pane.id),
    hydrated: true,
    loadNotice: notice,
  }
  emit()
}

export function dismissWorkspaceLoadNotice(): void {
  if (!state.loadNotice) return
  state = { ...state, loadNotice: null }
  emit()
}

export async function startWorkspacePersistence(api: WorkspaceLayoutApi): Promise<string | null> {
  persistApi = api
  const result = await api.get()
  const notice = result.notice ? describeLayoutNotice(result.notice) : null
  hydrateWorkspace(result.document, notice)
  return notice
}

export async function flushWorkspaceLayout(): Promise<void> {
  if (!persistApi || !state.hydrated) return
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
  const patch = toPatch(state)
  const api = persistApi
  saveChain = saveChain.then(() => api.set(patch)).catch(() => undefined)
  await saveChain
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
    hydrated: state.hydrated,
    loadNotice: state.loadNotice,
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

/** Primary chat session key restored from the layout, if any. */
export function restoredChatSessionKey(tree: LayoutNode = state.tree): string | null {
  const chat = listPanes(tree).find((pane) => pane.kind === 'chat' && pane.ref)
  return chat?.ref ?? null
}

/** Replace a missing chat session with the bot's newest (spec 0013). */
export function replaceChatPaneRef(paneId: string, sessionKey: string | null): void {
  if (!findPane(state.tree, paneId)) return
  const tree = updatePane(state.tree, paneId, { ref: sessionKey })
  setState({ ...state, tree })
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

export type { WorkspaceLayoutLoadNotice }
