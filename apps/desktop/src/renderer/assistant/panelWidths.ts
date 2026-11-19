export type PanelWidthConfig = {
  key: string
  default: number
  min: number
  max: number
}

export const SIDEBAR_WIDTH: PanelWidthConfig = {
  key: 'maru.sidebar-width',
  default: 272,
  min: 160,
  max: 420,
}

export const RIGHT_RAIL_WIDTH: PanelWidthConfig = {
  key: 'maru.right-rail-width',
  default: 320,
  min: 280,
  max: 560,
}

/** Pixels per arrow-key press on a panel separator. */
export const WIDTH_STEP = 10

export function clampWidth(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, Math.round(value)))
}

export function loadPanelWidth(config: PanelWidthConfig): number {
  try {
    const raw = window.localStorage.getItem(config.key)
    if (raw == null) return config.default
    const parsed = Number(raw)
    if (!Number.isFinite(parsed)) return config.default
    return clampWidth(parsed, config.min, config.max)
  } catch {
    return config.default
  }
}

export function savePanelWidth(config: PanelWidthConfig, value: number): void {
  const width = clampWidth(value, config.min, config.max)
  try {
    window.localStorage.setItem(config.key, String(width))
  } catch {
    // Storage can be unavailable; the width still applies for this session.
  }
}
