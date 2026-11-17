/**
 * Width-driven roster layout steps (issue #225 / specs 0009 · 0018).
 * Breakpoints use the sidebar panel width, not the window width.
 */

import { SIDEBAR_WIDTH } from './panelWidths'

/** Expanded roster below this width is medium; at/above is wide. */
export const ROSTER_WIDE_MIN = 260

/**
 * Medium layout minimum. Dragging the resize handle below this snaps to the rail.
 * Matches `SIDEBAR_WIDTH.min` so expanded widths stay in the remembered range.
 */
export const ROSTER_MEDIUM_MIN = SIDEBAR_WIDTH.min

/** Inside medium, pinned grid uses 2 columns at/above this width, else 1. */
export const ROSTER_MEDIUM_TWO_COL_MIN = 230

/** Collapsed avatar rail width (DESIGN.md `--sidebar-rail-width`). */
export const SIDEBAR_RAIL_WIDTH = 64

export type RosterLayout = 'wide' | 'medium' | 'rail'

export function rosterLayout(width: number, collapsed: boolean): RosterLayout {
  if (collapsed) return 'rail'
  if (width >= ROSTER_WIDE_MIN) return 'wide'
  return 'medium'
}

/** Pinned grid column count for the current layout step. */
export function pinnedColumns(width: number, collapsed = false): number {
  const layout = rosterLayout(width, collapsed)
  if (layout === 'rail') return 1
  if (layout === 'wide') return 3
  return width >= ROSTER_MEDIUM_TWO_COL_MIN ? 2 : 1
}

export function showTileSubtitle(layout: RosterLayout): boolean {
  return layout === 'wide'
}

/** List preview clamp: wide keeps a fuller line; medium shortens. */
export function previewMaxChars(layout: RosterLayout): number {
  if (layout === 'medium') return 36
  if (layout === 'wide') return 72
  return 0
}

export function truncatePreview(text: string, layout: RosterLayout): string {
  const max = previewMaxChars(layout)
  if (max <= 0 || text.length <= max) return text
  return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`
}
