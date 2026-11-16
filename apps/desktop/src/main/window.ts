import type { BrowserWindowConstructorOptions, Rectangle } from 'electron'
import type { WindowBounds } from '../shared/workspace-layout'

/** Vertically centers the 12px traffic lights in `--size-topbar` (52px). */
const TRAFFIC_LIGHT_POSITION = { x: 16, y: 18 }

export const DEFAULT_WINDOW_WIDTH = 1200
export const DEFAULT_WINDOW_HEIGHT = 800
export const MIN_WINDOW_WIDTH = 640
export const MIN_WINDOW_HEIGHT = 400

export type DisplayBounds = {
  readonly id: number
  readonly bounds: Rectangle
  readonly workArea: Rectangle
}

/**
 * Keep saved bounds on screen. Prefer the saved display; otherwise the display
 * that intersects most; if none, cascade from the primary work area.
 */
export function clampWindowBounds(
  saved: WindowBounds | null | undefined,
  displays: readonly DisplayBounds[],
  primaryId: number | null = displays[0]?.id ?? null,
): { bounds: WindowBounds; displayId: number | null } {
  const fallbackDisplay =
    displays.find((display) => display.id === primaryId) ?? displays[0] ?? null
  const fallback: WindowBounds = {
    x: fallbackDisplay?.workArea.x ?? 0,
    y: fallbackDisplay?.workArea.y ?? 0,
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT,
  }
  if (!saved) {
    return { bounds: fallback, displayId: fallbackDisplay?.id ?? null }
  }

  const width = Math.max(MIN_WINDOW_WIDTH, Math.round(saved.width))
  const height = Math.max(MIN_WINDOW_HEIGHT, Math.round(saved.height))
  const rect = { x: Math.round(saved.x), y: Math.round(saved.y), width, height }

  const preferred =
    displays.find((display) => display.id === primaryId) ??
    displays.find((display) => intersects(display.bounds, rect)) ??
    fallbackDisplay

  if (!preferred) {
    return { bounds: { ...rect, width, height }, displayId: null }
  }

  const area = preferred.workArea
  const next: WindowBounds = {
    width: Math.min(width, area.width),
    height: Math.min(height, area.height),
    x: clamp(rect.x, area.x, area.x + area.width - Math.min(width, area.width)),
    y: clamp(rect.y, area.y, area.y + area.height - Math.min(height, area.height)),
  }
  return { bounds: next, displayId: preferred.id }
}

function intersects(a: Rectangle, b: Rectangle): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min
  return Math.min(max, Math.max(min, value))
}

export function mainWindowOptions(
  preload: string,
  platform: NodeJS.Platform = process.platform,
  bounds?: WindowBounds | null,
): BrowserWindowConstructorOptions {
  const size = bounds ?? {
    x: 0,
    y: 0,
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT,
  }
  const options: BrowserWindowConstructorOptions = {
    title: 'Maru',
    x: bounds ? size.x : undefined,
    y: bounds ? size.y : undefined,
    width: size.width,
    height: size.height,
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    show: false,
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Browser panes use <webview>; will-attach-webview hardening is in main/browser.
      webviewTag: true,
    },
  }
  if (platform === 'darwin') {
    options.titleBarStyle = 'hiddenInset'
    options.trafficLightPosition = TRAFFIC_LIGHT_POSITION
  }
  return options
}
