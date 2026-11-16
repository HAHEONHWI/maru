/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BROWSER_PARTITION } from '../../shared/browser'
import {
  acquireGuest,
  attachGuest,
  detachGuest,
  destroyGuest,
  hasGuest,
  resetGuestRegistry,
  transferGuests,
} from './guestRegistry'

beforeEach(() => {
  resetGuestRegistry()
  // jsdom has no <webview>; stub createElement for the guest registry.
  const original = document.createElement.bind(document)
  vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
    if (tag === 'webview') {
      const el = original('div')
      el.setAttribute('partition', '')
      Object.assign(el, {
        getWebContentsId: () => 1,
        getURL: () => '',
        getTitle: () => '',
        canGoBack: () => false,
        canGoForward: () => false,
        goBack: () => undefined,
        goForward: () => undefined,
        reload: () => undefined,
        stop: () => undefined,
        setZoomFactor: () => undefined,
        loadURL: () => undefined,
      })
      return el
    }
    return original(tag)
  })
})

afterEach(() => {
  resetGuestRegistry()
  vi.restoreAllMocks()
})

describe('guestRegistry', () => {
  it('reuses one guest per pane id with the persist partition', () => {
    const a = acquireGuest('pane-a')
    const again = acquireGuest('pane-a')
    expect(again).toBe(a)
    expect(a.getAttribute('partition')).toBe(BROWSER_PARTITION)
    expect(hasGuest('pane-a')).toBe(true)
  })

  it('moves the guest between containers without recreating it', () => {
    const first = document.createElement('div')
    const second = document.createElement('div')
    document.body.append(first, second)
    const guest = attachGuest('pane-a', first)
    expect(guest.parentElement).toBe(first)
    attachGuest('pane-a', second)
    expect(guest.parentElement).toBe(second)
    expect(first.contains(guest)).toBe(false)
    detachGuest('pane-a')
    expect(guest.parentElement).toBeNull()
    expect(hasGuest('pane-a')).toBe(true)
    destroyGuest('pane-a')
    expect(hasGuest('pane-a')).toBe(false)
  })

  it('transfers guests when pane content swaps slot ids', () => {
    const a = acquireGuest('slot-1')
    const b = acquireGuest('slot-2')
    transferGuests('slot-1', 'slot-2')
    expect(acquireGuest('slot-1')).toBe(b)
    expect(acquireGuest('slot-2')).toBe(a)
  })
})
