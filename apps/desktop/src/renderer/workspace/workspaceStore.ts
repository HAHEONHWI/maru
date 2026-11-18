import { useSyncExternalStore } from 'react'
import { clampBrowserZoom } from '../../shared/browser'
import { normalizeAddress } from '../../shared/browser-address'
import type { PaneWindowsApi } from '../../shared/pane-windows'
import { parseSessionKey, type SessionKey } from '../../shared/runs'
import { destroyGuest, transferGuests } from '../browser/guestRegistry'
import {
  describeLayoutNotice,
  type PoppedOutWindowV1,
  type WindowBounds,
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
 * Main owns `workspace-layout.json`; this store hydrates once and pushes
 * debounced patches over the typed preload bridge (ADR 0010).
 * Keyboard split/focus/move/maximize/close live here too (#115 / #138).
 */

export type WorkspaceState = {
  readonly tree: LayoutNode
  readonly focusedPaneId: string
  readonly maximizedPaneId: string | null
  /** Pane ids currently shown in their own windows. */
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
let paneWindowsApi: PaneWindowsApi | null = null
let saveTimer: ReturnType<typeof setTimeout> | null = null
let saveChain: Promise<unknown> = Promise.resolve()
/** Per-pane browser zoom as percent (50–300), matching workspace-layout.json. */
let paneZooms: Record<string, number> = {}
/** Local copy of popped-out entries for patches (main owns live bounds). */
let poppedOutEntries: PoppedOutWindowV1[] = []

function emit(): void {
  for (const listener of listeners) listener()
}

/**
 * A New pane picker lives only while it has focus: focusing anything else
 * (click away, sidebar pick, keyboard focus move) removes it, so a picker can
 * never linger as an empty column.
 */
function dropAbandonedPicker(previous: WorkspaceState, next: WorkspaceState): WorkspaceState {
  if (previous.focusedPaneId === next.focusedPaneId) return next
  const picker = findPane(next.tree, previous.focusedPaneId)
  if (!picker || picker.kind !== 'new') return next
  const tree = closePane(next.tree, picker.id)
  return {
    ...next,
    tree,
    focusedPaneId: ensureFocus(tree, next.focusedPaneId),
    maximizedPaneId:
      next.maximizedPaneId && findPane(tree, next.maximizedPaneId) ? next.maximizedPaneId : null,
  }
}

function setState(next: WorkspaceState): void {
  state = dropAbandonedPicker(state, next)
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
    poppedOut: poppedOutEntries,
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
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = null
  persistApi = null
  paneWindowsApi = null
  paneZooms = {}
  poppedOutEntries = []
  state = defaultState()
  emit()
}

/** Zoom factor (0.5–3) for BrowserView; stored as percent for persistence. */
export function getPaneZoom(paneId: string): number {
  const percent = paneZooms[paneId]
  return percent === undefined ? 1 : clampBrowserZoom(percent / 100)
}

export function setPaneZoom(paneId: string, factor: number): void {
  const percent = Math.round(clampBrowserZoom(factor) * 100)
  if (paneZooms[paneId] === percent) return
  paneZooms = { ...paneZooms, [paneId]: percent }
  scheduleSave()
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

/** A picker is a transient choice, so a saved layout never brings one back. */
function withoutPickers(tree: LayoutNode): LayoutNode {
  return listPanes(tree)
    .filter((pane) => pane.kind === 'new')
    .reduce((next, picker) => closePane(next, picker.id), tree)
}

export function hydrateWorkspace(document: WorkspaceLayoutDocument, notice: string | null): void {
  const tree = withoutPickers(document.tree)
  const focusedPaneId = ensureFocus(tree, document.focusedPaneId)
  paneZooms = { ...document.paneZooms }
  poppedOutEntries = [...document.poppedOut]
  state = {
    tree,
    focusedPaneId,
    maximizedPaneId:
      document.maximizedPaneId && findPane(tree, document.maximizedPaneId)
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

/** Wire pop-out window IPC (main window only). */
export function startPaneWindows(api: PaneWindowsApi): () => void {
  paneWindowsApi = api
  const stopDock = api.onDockRequest((pane) => {
    dockPaneIntoWorkspace(pane)
  })
  const stopClosed = api.onClosedPane((paneId) => {
    markPaneClosedFromPopout(paneId)
  })
  return () => {
    stopDock()
    stopClosed()
    if (paneWindowsApi === api) paneWindowsApi = null
  }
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
 * Focuses an existing pane that already shows it. `intoPaneId` names the New
 * pane picker that asked for it, which the session replaces. Otherwise fills a
 * focused picker or splits the focused pane to the right.
 */
export function openSessionInPane(key: SessionKey, opts?: { intoPaneId?: string }): void {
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

  const picker = opts?.intoPaneId ? findPane(state.tree, opts.intoPaneId) : null
  if (picker?.kind === 'new') {
    const tree = updatePane(state.tree, picker.id, { kind, ref: key })
    setState({ ...state, tree, focusedPaneId: picker.id, maximizedPaneId: null })
    return
  }

  const focused = findPane(state.tree, state.focusedPaneId)
  const focusId = focused?.id ?? listPanes(state.tree)[0]?.id
  if (!focusId) return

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

/** Return to the default one-chat layout; closes pop-outs, destroys guests, clears zoom. */
export function resetLayout(): void {
  const api = paneWindowsBridge()
  for (const entry of [...poppedOutEntries]) {
    void api?.closePane(entry.id)
  }
  poppedOutEntries = []
  for (const pane of listPanes(state.tree)) {
    if (pane.kind === 'browser') destroyGuest(pane.id)
  }
  paneZooms = {}
  const tree = createDefaultLayout()
  setState({
    tree,
    focusedPaneId: tree.id,
    maximizedPaneId: null,
    poppedOutPaneIds: [],
    hydrated: state.hydrated,
    loadNotice: state.loadNotice,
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

/**
 * Put a terminal or run into an existing pane (for example New terminal after
 * a restored shell ended). Focuses that pane.
 */
export function replacePaneSession(paneId: string, key: SessionKey): void {
  const parsed = parseSessionKey(key)
  if (!parsed || !findPane(state.tree, paneId)) return
  const kind: PaneKind = parsed.kind === 'term' ? 'terminal' : 'run'
  const tree = updatePane(state.tree, paneId, { kind, ref: key })
  setState({
    ...state,
    tree,
    focusedPaneId: paneId,
    maximizedPaneId: state.maximizedPaneId === paneId ? paneId : state.maximizedPaneId,
  })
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
  // Already bound: leave focus alone so a picker or terminal keeps it.
  if (target.ref === sessionKey) return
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

/**
 * Split the focused pane; inserts a New pane picker on the given side.
 * An open picker is reused, so repeated ⌘T never stacks empty pickers.
 */
export function splitFocusedPane(direction: 'row' | 'column'): string | null {
  const openPicker = listPanes(state.tree).find((pane) => pane.kind === 'new')
  if (openPicker) {
    focusPane(openPicker.id)
    return openPicker.id
  }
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

function newPopoutWindowId(paneId: string): string {
  return `popout-${paneId}`
}

/**
 * Suggest bounds next to the main window at roughly the pane's on-screen size.
 */
export function suggestPopOutBounds(paneEl: HTMLElement | null): WindowBounds {
  const fallback: WindowBounds = { x: 80, y: 80, width: 480, height: 360 }
  if (!paneEl || typeof window === 'undefined') return fallback
  const rect = paneEl.getBoundingClientRect()
  const width = Math.max(240, Math.round(rect.width))
  const height = Math.max(160, Math.round(rect.height))
  // Screen coordinates relative to this window's top-left (Electron aligns them).
  return {
    x: Math.round(window.screenX + window.outerWidth + 12),
    y: Math.round(window.screenY + Math.max(0, rect.top)),
    width,
    height,
  }
}

/** Pop the pane into its own window (main creates the BrowserWindow). */
export function requestPopOut(paneId: string, title = 'Pane'): void {
  const pane = findPane(state.tree, paneId)
  if (!pane || !paneWindowsApi) return
  if (state.poppedOutPaneIds.includes(paneId)) return

  const slot =
    typeof document !== 'undefined'
      ? document.querySelector(`[data-pane-id="${CSS.escape(paneId)}"]`)
      : null
  const bounds = suggestPopOutBounds(
    slot && typeof HTMLElement !== 'undefined' && slot instanceof HTMLElement ? slot : null,
  )
  const windowId = newPopoutWindowId(paneId)
  // Browser guests remount in the new window (shared partition keeps logins).
  if (pane.kind === 'browser') destroyGuest(paneId)
  const entry: PoppedOutWindowV1 = {
    id: windowId,
    pane,
    bounds,
    displayId: null,
  }

  const fallback =
    state.focusedPaneId === paneId ? neighborPreference(state.tree, paneId) : state.focusedPaneId
  const tree = closePane(state.tree, paneId)
  const focusedPaneId = ensureFocus(tree, fallback)
  poppedOutEntries = [...poppedOutEntries.filter((item) => item.pane.id !== paneId), entry]
  setState({
    tree,
    focusedPaneId,
    maximizedPaneId:
      state.maximizedPaneId && findPane(tree, state.maximizedPaneId) ? state.maximizedPaneId : null,
    poppedOutPaneIds: poppedOutEntries.map((item) => item.pane.id),
    hydrated: state.hydrated,
    loadNotice: state.loadNotice,
  })

  void paneWindowsApi.open({
    id: windowId,
    pane,
    bounds,
    displayId: null,
    title,
  })
}

/** Insert a docked pane to the right of the focused pane (spec 0013). */
export function dockPaneIntoWorkspace(pane: PaneNode): void {
  poppedOutEntries = poppedOutEntries.filter((item) => item.pane.id !== pane.id)
  if (findPane(state.tree, pane.id)) {
    setState({
      ...state,
      poppedOutPaneIds: poppedOutEntries.map((item) => item.pane.id),
      focusedPaneId: pane.id,
      maximizedPaneId: null,
    })
    return
  }

  const focus = findPane(state.tree, state.focusedPaneId)
  const focusId = focus?.id ?? listPanes(state.tree)[0]?.id
  if (!focusId) {
    setState({
      tree: pane,
      focusedPaneId: pane.id,
      maximizedPaneId: null,
      poppedOutPaneIds: poppedOutEntries.map((item) => item.pane.id),
      hydrated: state.hydrated,
      loadNotice: state.loadNotice,
    })
    return
  }

  const tree = splitPane(state.tree, focusId, 'row', pane, 'after')
  setState({
    tree,
    focusedPaneId: pane.id,
    maximizedPaneId: null,
    poppedOutPaneIds: poppedOutEntries.map((item) => item.pane.id),
    hydrated: state.hydrated,
    loadNotice: state.loadNotice,
  })
}

/** Pane was closed from its pop-out window (not docked). */
export function markPaneClosedFromPopout(paneId: string): void {
  poppedOutEntries = poppedOutEntries.filter((item) => item.pane.id !== paneId)
  setState({
    ...state,
    poppedOutPaneIds: poppedOutEntries.map((item) => item.pane.id),
  })
}

function paneWindowsBridge(): PaneWindowsApi | null {
  return (
    paneWindowsApi ?? (typeof window !== 'undefined' ? (window.maru?.paneWindows ?? null) : null)
  )
}

/** Ask main to dock the focused (or given) popped-out pane — used from a pop-out window. */
export function requestDockBack(windowId: string): void {
  void paneWindowsBridge()?.dock(windowId)
}

/** Dock every popped-out window back into the main tree (palette / main window). */
export function requestDockAllPoppedOut(): void {
  const api = paneWindowsBridge()
  if (!api) return
  for (const entry of [...poppedOutEntries]) {
    void api.dock(entry.id)
  }
}

/** Close the pane from a pop-out window without docking. */
export function requestClosePopoutPane(windowId: string): void {
  void paneWindowsBridge()?.closePane(windowId)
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

export type { WorkspaceLayoutLoadNotice }
