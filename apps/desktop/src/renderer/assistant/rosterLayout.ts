import { SIDEBAR_WIDTH } from './panelWidths'

export const ROSTER_WIDE_MIN = 260

export const ROSTER_MEDIUM_MIN = SIDEBAR_WIDTH.min

export const ROSTER_MEDIUM_TWO_COL_MIN = 230

export const SIDEBAR_RAIL_WIDTH = 64

export type RosterLayout = 'wide' | 'medium' | 'rail'

export function rosterLayout(width: number, collapsed: boolean): RosterLayout {
  if (collapsed) return 'rail'
  if (width >= ROSTER_WIDE_MIN) return 'wide'
  return 'medium'
}

export function pinnedColumns(width: number, collapsed = false): number {
  const layout = rosterLayout(width, collapsed)
  if (layout === 'rail') return 1
  if (layout === 'wide') return 3
  return width >= ROSTER_MEDIUM_TWO_COL_MIN ? 2 : 1
}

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
