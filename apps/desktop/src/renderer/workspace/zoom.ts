import { fileUrlFromRef } from '../../shared/artifact-ref'
import { BROWSER_ZOOM_STEP, clampBrowserZoom } from '../../shared/browser'
import { findPane } from './splitTree'
import type { ZoomStep } from './workspaceKeys'
import { getPaneZoom, getWorkspaceState, setPaneZoom } from './workspaceStore'

export { matchZoomKey, type ZoomStep } from './workspaceKeys'

export type ZoomTarget =
  | { readonly kind: 'pane'; readonly paneId: string }
  | { readonly kind: 'window' }
  | { readonly kind: 'browser' }

const WINDOW_ZOOM_KEY = 'maru.window-zoom'

/**
 * What a zoom key changes: the pane that holds the focus, or the whole window when the focus is in no pane.
 * A browser pane, and a file artifact pane, zoom their own page, so their keys are left to them.
 */
export function zoomTarget(focus: Element | null): ZoomTarget {
  if (!focus || focus.closest('[role="dialog"], [role="alertdialog"]')) return { kind: 'window' }
  const paneId = focus.closest<HTMLElement>('.workspace-slot[data-pane-id]')?.dataset['paneId']
  if (!paneId) return { kind: 'window' }
  const pane = findPane(getWorkspaceState().tree, paneId)
  if (!pane) return { kind: 'window' }
  if (pane.kind === 'browser' || fileUrlFromRef(pane.ref)) return { kind: 'browser' }
  return { kind: 'pane', paneId }
}

export function steppedZoom(current: number, step: ZoomStep): number {
  if (step === 'reset') return 1
  return clampBrowserZoom(current + (step === 'in' ? BROWSER_ZOOM_STEP : -BROWSER_ZOOM_STEP))
}

/** True when the key was used. False for a browser pane, which handles it itself. */
export function applyZoom(step: ZoomStep, focus: Element | null): boolean {
  const target = zoomTarget(focus)
  if (target.kind === 'browser') return false
  if (target.kind === 'pane') {
    setPaneZoom(target.paneId, steppedZoom(getPaneZoom(target.paneId), step))
    return true
  }
  const api = window.maru?.zoom
  if (!api) return false
  const next = steppedZoom(api.get(), step)
  api.set(next)
  try {
    localStorage.setItem(WINDOW_ZOOM_KEY, String(Math.round(next * 100)))
  } catch {
    return true
  }
  return true
}

/** Puts the window back at the size it was left at. */
export function restoreWindowZoom(): void {
  const api = window.maru?.zoom
  if (!api) return
  let stored: string | null = null
  try {
    stored = localStorage.getItem(WINDOW_ZOOM_KEY)
  } catch {
    return
  }
  const percent = stored === null ? Number.NaN : Number(stored)
  if (!Number.isFinite(percent)) return
  const factor = clampBrowserZoom(percent / 100)
  if (api.get() !== factor) api.set(factor)
}
