import type { BrowserWindowConstructorOptions, Rectangle } from 'electron'
import type { ResolvedTheme, WindowMaterial } from '../shared/window-material'
import type { WindowBounds } from '../shared/workspace-layout'

/** Vertically centers the 12px traffic lights in `--size-topbar` (52px). */
const TRAFFIC_LIGHT_POSITION = { x: 16, y: 18 }
/** Vertically centers traffic lights in the pane header (`--size-control` 30px). */
const PANE_TRAFFIC_LIGHT_POSITION = { x: 12, y: 9 }

export const DEFAULT_WINDOW_WIDTH = 1200
export const DEFAULT_WINDOW_HEIGHT = 800
export const MIN_WINDOW_WIDTH = 640
export const MIN_WINDOW_HEIGHT = 400
/** Popped-out panes can be as small as the pane minimums (spec 0013). */
export const MIN_PANE_WINDOW_WIDTH = 240
export const MIN_PANE_WINDOW_HEIGHT = 160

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
  limits: { minWidth: number; minHeight: number; defaultWidth: number; defaultHeight: number } = {
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    defaultWidth: DEFAULT_WINDOW_WIDTH,
    defaultHeight: DEFAULT_WINDOW_HEIGHT,
  },
): { bounds: WindowBounds; displayId: number | null } {
  const fallbackDisplay =
    displays.find((display) => display.id === primaryId) ?? displays[0] ?? null
  const fallback: WindowBounds = {
    x: fallbackDisplay?.workArea.x ?? 0,
    y: fallbackDisplay?.workArea.y ?? 0,
    width: limits.defaultWidth,
    height: limits.defaultHeight,
  }
  if (!saved) {
    return { bounds: fallback, displayId: fallbackDisplay?.id ?? null }
  }

  const width = Math.max(limits.minWidth, Math.round(saved.width))
  const height = Math.max(limits.minHeight, Math.round(saved.height))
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

/** Cascade a missing display from the main window's top left (spec 0013). */
export function clampPaneWindowBounds(
  saved: WindowBounds | null | undefined,
  displays: readonly DisplayBounds[],
  preferredDisplayId: number | null,
  cascadeFrom: WindowBounds | null = null,
): { bounds: WindowBounds; displayId: number | null } {
  const base =
    saved ??
    (cascadeFrom
      ? {
          x: cascadeFrom.x + 24,
          y: cascadeFrom.y + 24,
          width: Math.max(MIN_PANE_WINDOW_WIDTH, Math.round(cascadeFrom.width * 0.4)),
          height: Math.max(MIN_PANE_WINDOW_HEIGHT, Math.round(cascadeFrom.height * 0.5)),
        }
      : null)
  return clampWindowBounds(base, displays, preferredDisplayId, {
    minWidth: MIN_PANE_WINDOW_WIDTH,
    minHeight: MIN_PANE_WINDOW_HEIGHT,
    defaultWidth: 480,
    defaultHeight: 360,
  })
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

/** Options for a single popped-out pane window (ADR 0010). */
export function paneWindowOptions(
  preload: string,
  title: string,
  platform: NodeJS.Platform = process.platform,
  bounds?: WindowBounds | null,
): BrowserWindowConstructorOptions {
  const size = bounds ?? {
    x: 0,
    y: 0,
    width: 480,
    height: 360,
  }
  const options: BrowserWindowConstructorOptions = {
    title,
    x: bounds ? size.x : undefined,
    y: bounds ? size.y : undefined,
    width: size.width,
    height: size.height,
    minWidth: MIN_PANE_WINDOW_WIDTH,
    minHeight: MIN_PANE_WINDOW_HEIGHT,
    show: false,
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
    },
  }
  if (platform === 'darwin') {
    options.titleBarStyle = 'hiddenInset'
    options.trafficLightPosition = PANE_TRAFFIC_LIGHT_POSITION
  }
  return options
}

type MaterialWindow = {
  setVibrancy: (type: 'under-window' | null) => void
  setBackgroundColor: (color: string) => void
}

/** macOS vibrancy for Transparent. Other platforms stay opaque. */
export function applyWindowMaterial(
  window: MaterialWindow,
  material: WindowMaterial,
  theme: ResolvedTheme,
  platform: NodeJS.Platform,
): void {
  if (platform !== 'darwin') return
  if (material === 'transparent') {
    window.setBackgroundColor('#00000000')
    window.setVibrancy('under-window')
    return
  }
  window.setVibrancy(null)
  window.setBackgroundColor(theme === 'light' ? '#ffffff' : '#111111')
}
