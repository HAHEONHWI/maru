/**
 * Keeps one `<webview>` guest per browser pane id (ADR 0010 / spec 0013).
 * React remounts (swap, maximize) only detach and reattach; close destroys.
 */
import { BROWSER_PARTITION } from '../../shared/browser'

export type BrowserGuestElement = HTMLElement & {
  src: string
  getURL(): string
  getTitle(): string
  canGoBack(): boolean
  canGoForward(): boolean
  goBack(): void
  goForward(): void
  reload(): void
  stop(): void
  setZoomFactor(factor: number): void
  loadURL(url: string): void
  getWebContentsId(): number
  addEventListener(type: string, listener: (event: Event) => void): void
  removeEventListener(type: string, listener: (event: Event) => void): void
}

type GuestRecord = {
  readonly element: BrowserGuestElement
  container: HTMLElement | null
}

const guests = new Map<string, GuestRecord>()

function createGuestElement(): BrowserGuestElement {
  const element = document.createElement('webview') as BrowserGuestElement
  element.className = 'browser-view-guest'
  element.setAttribute('partition', BROWSER_PARTITION)
  element.style.display = 'flex'
  element.style.flex = '1'
  element.style.width = '100%'
  element.style.height = '100%'
  element.style.border = '0'
  return element
}

/** Get or create the guest for a pane. Does not attach it to the DOM. */
export function acquireGuest(paneId: string): BrowserGuestElement {
  const existing = guests.get(paneId)
  if (existing) return existing.element
  const element = createGuestElement()
  guests.set(paneId, { element, container: null })
  return element
}

/** Move the guest into `container` (no-op if already there). */
export function attachGuest(paneId: string, container: HTMLElement): BrowserGuestElement {
  const guest = acquireGuest(paneId)
  const record = guests.get(paneId)
  if (!record) return guest
  if (record.container === container && guest.parentElement === container) return guest
  if (guest.parentElement && guest.parentElement !== container) {
    guest.parentElement.removeChild(guest)
  }
  if (guest.parentElement !== container) container.appendChild(guest)
  guests.set(paneId, { element: guest, container })
  return guest
}

/** Detach from the DOM but keep the guest alive for a later attach. */
export function detachGuest(paneId: string): void {
  const record = guests.get(paneId)
  if (!record) return
  if (record.element.parentElement) {
    record.element.parentElement.removeChild(record.element)
  }
  guests.set(paneId, { element: record.element, container: null })
}

/** Destroy the guest when the pane closes. */
export function destroyGuest(paneId: string): void {
  const record = guests.get(paneId)
  if (!record) return
  if (record.element.parentElement) {
    record.element.parentElement.removeChild(record.element)
  }
  guests.delete(paneId)
}

/**
 * After a content swap between two pane ids, exchange guest records so the
 * page follows the browser content to its new slot id.
 */
export function transferGuests(aId: string, bId: string): void {
  if (aId === bId) return
  const a = guests.get(aId)
  const b = guests.get(bId)
  if (!a && !b) return
  if (a) detachGuest(aId)
  if (b) detachGuest(bId)
  guests.delete(aId)
  guests.delete(bId)
  if (b) guests.set(aId, { element: b.element, container: null })
  if (a) guests.set(bId, { element: a.element, container: null })
}

export function guestWebContentsId(paneId: string): number | null {
  const record = guests.get(paneId)
  if (!record) return null
  try {
    return record.element.getWebContentsId()
  } catch {
    return null
  }
}

export function hasGuest(paneId: string): boolean {
  return guests.has(paneId)
}

/** Test helper. */
export function resetGuestRegistry(): void {
  for (const id of [...guests.keys()]) destroyGuest(id)
}
