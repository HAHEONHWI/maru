import { focusPaneContent } from '../workspace/focusPaneContent'
import { findPane } from '../workspace/splitTree'
import { getWorkspaceState, openUrlInPane } from '../workspace/workspaceStore'
import { httpLinkFromHref, isOpenableHttpUrl } from './httpLink'

function focusOpenedPane(): void {
  const paneId = getWorkspaceState().focusedPaneId
  if (!paneId) return
  const pane = findPane(getWorkspaceState().tree, paneId)
  if (!pane) return
  const focus = () => {
    if (typeof document === 'undefined') return
    focusPaneContent(pane.id, pane.kind)
  }
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(focus)
    return
  }
  focus()
}

/** Open an http(s) URL in a browser pane (spec 0013). Other schemes are ignored. */
export function openLinkInBrowserPane(raw: string): void {
  const url = httpLinkFromHref(raw) ?? (isOpenableHttpUrl(raw) ? raw.trim() : null)
  if (!url) return
  openUrlInPane(url)
  focusOpenedPane()
}

/** Open an http(s) URL in the system default browser ("Aside"). */
export function openLinkInAside(raw: string): void {
  const url = httpLinkFromHref(raw) ?? (isOpenableHttpUrl(raw) ? raw.trim() : null)
  if (!url) return
  void window.maru?.browser?.openExternal(url)
}

/** Copy the link text. Returns whether clipboard write was attempted. */
export async function copyLink(raw: string): Promise<boolean> {
  const url = httpLinkFromHref(raw) ?? (isOpenableHttpUrl(raw) ? raw.trim() : null)
  if (!url || !navigator.clipboard?.writeText) return false
  await navigator.clipboard.writeText(url)
  return true
}

/**
 * Decide how a pointer activation should open a link.
 * Chat: plain click → pane, ⇧-click → Aside.
 * Terminal: ⌘/Ctrl-click → pane, ⇧-click → Aside (plain click selects).
 */
export function linkOpenTarget(
  event: Pick<MouseEvent, 'shiftKey' | 'metaKey' | 'ctrlKey'>,
  source: 'chat' | 'terminal',
): 'pane' | 'aside' | null {
  if (event.shiftKey) return 'aside'
  if (source === 'chat') return 'pane'
  if (event.metaKey || event.ctrlKey) return 'pane'
  return null
}

export function openLinkFromGesture(
  raw: string,
  event: Pick<MouseEvent, 'shiftKey' | 'metaKey' | 'ctrlKey'>,
  source: 'chat' | 'terminal',
): void {
  const target = linkOpenTarget(event, source)
  if (target === 'pane') openLinkInBrowserPane(raw)
  else if (target === 'aside') openLinkInAside(raw)
}
