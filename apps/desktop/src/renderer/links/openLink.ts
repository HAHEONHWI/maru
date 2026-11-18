import { isExternalUrl } from '../../shared/browser'
import { writeClipboardText } from '../clipboard'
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

/** Open a URL in the system default browser ("Aside"): http(s) and mailto only. */
export function openLinkInAside(raw: string): void {
  const url = raw.trim()
  if (!isExternalUrl(url)) return
  void window.maru?.browser?.openExternal(url)
}

/** Copy the link text. Returns whether clipboard write was attempted. */
export async function copyLink(raw: string): Promise<boolean> {
  const url = httpLinkFromHref(raw) ?? (isOpenableHttpUrl(raw) ? raw.trim() : null)
  if (!url) return false
  await writeClipboardText(url)
  return true
}

/** Chat links: plain click opens a browser pane, ⇧-click opens Aside. */
export function linkOpenTarget(event: Pick<MouseEvent, 'shiftKey'>): 'pane' | 'aside' {
  return event.shiftKey ? 'aside' : 'pane'
}

export function openLinkFromGesture(raw: string, event: Pick<MouseEvent, 'shiftKey'>): void {
  if (linkOpenTarget(event) === 'pane') openLinkInBrowserPane(raw)
  else openLinkInAside(raw)
}
