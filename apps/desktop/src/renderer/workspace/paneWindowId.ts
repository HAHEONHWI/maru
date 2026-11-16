import { PANE_WINDOW_QUERY } from '../../shared/pane-windows'

/** Read the popped-out window id from the renderer URL, if any. */
export function readPaneWindowId(): string | null {
  if (typeof window === 'undefined') return null
  return new URLSearchParams(window.location.search).get(PANE_WINDOW_QUERY)
}
