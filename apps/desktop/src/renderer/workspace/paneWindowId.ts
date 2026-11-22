import { PANE_WINDOW_QUERY } from '../../shared/pane-windows'

export function readPaneWindowId(): string | null {
  if (typeof window === 'undefined') return null
  return new URLSearchParams(window.location.search).get(PANE_WINDOW_QUERY)
}
