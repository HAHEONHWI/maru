/**
 * Pop-out pane windows (spec 0013, ADR 0010).
 * Main owns BrowserWindow creation; renderers request open/dock over IPC.
 */

import type { PaneNode, WindowBounds } from './workspace-layout'

export const PANE_WINDOW_CHANNELS = {
  open: 'pane-windows:open',
  dock: 'pane-windows:dock',
  closePane: 'pane-windows:close-pane',
  /** Main → main window: insert this pane back into the tree. */
  dockRequest: 'pane-windows:dock-request',
  /** Main → main window: pane was closed from its pop-out (not docked). */
  closedPane: 'pane-windows:closed-pane',
} as const

/** Query key on the renderer URL for a popped-out window. */
export const PANE_WINDOW_QUERY = 'paneWindow'

export type PaneWindowOpenInput = {
  readonly id: string
  readonly pane: PaneNode
  readonly bounds: WindowBounds
  readonly displayId: number | null
  readonly title: string
}

export type PaneDockTarget = 'split' | 'tabs'

export type PaneDockRequest = {
  readonly pane: PaneNode
  readonly target: PaneDockTarget
}

export function parsePaneDockTarget(raw: unknown): PaneDockTarget {
  return raw === 'tabs' ? 'tabs' : 'split'
}

export type PaneWindowsApi = {
  open(input: PaneWindowOpenInput): Promise<void>
  /** Dock back into the main window (also used for window close / ⌘W). */
  dock(id: string, target?: PaneDockTarget): Promise<void>
  /** Close the pane itself without docking (header Close / confirm). */
  closePane(id: string): Promise<void>
  onDockRequest(listener: (pane: PaneNode, target: PaneDockTarget) => void): () => void
  onClosedPane(listener: (paneId: string) => void): () => void
}

export function parsePaneWindowOpen(raw: unknown): PaneWindowOpenInput | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Partial<PaneWindowOpenInput>
  if (typeof value.id !== 'string' || value.id.length === 0) return null
  if (!value.pane || typeof value.pane !== 'object') return null
  const pane = value.pane as Partial<PaneNode>
  if (
    pane.type !== 'pane' ||
    typeof pane.id !== 'string' ||
    pane.id.length === 0 ||
    typeof pane.kind !== 'string' ||
    (pane.ref !== null && typeof pane.ref !== 'string')
  ) {
    return null
  }
  if (!value.bounds || typeof value.bounds !== 'object') return null
  const bounds = value.bounds as Partial<WindowBounds>
  if (
    typeof bounds.x !== 'number' ||
    !Number.isFinite(bounds.x) ||
    typeof bounds.y !== 'number' ||
    !Number.isFinite(bounds.y) ||
    typeof bounds.width !== 'number' ||
    !Number.isFinite(bounds.width) ||
    bounds.width < 1 ||
    typeof bounds.height !== 'number' ||
    !Number.isFinite(bounds.height) ||
    bounds.height < 1
  ) {
    return null
  }
  if (
    value.displayId !== null &&
    value.displayId !== undefined &&
    (typeof value.displayId !== 'number' || !Number.isFinite(value.displayId))
  ) {
    return null
  }
  if (typeof value.title !== 'string') return null
  return {
    id: value.id,
    pane: {
      type: 'pane',
      id: pane.id,
      kind: pane.kind as PaneNode['kind'],
      ref: pane.ref ?? null,
    },
    bounds: {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
    },
    displayId: value.displayId ?? null,
    title: value.title,
  }
}
