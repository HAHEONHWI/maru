import { afterEach, describe, expect, it, vi } from 'vitest'

const links = vi.hoisted(() => ({ openLinkFromGesture: vi.fn(), openLinkInAside: vi.fn() }))
vi.mock('../../links/openLink', () => links)

const { openPdfLink } = await import('./pdfLinks')

afterEach(() => vi.clearAllMocks())

describe('openPdfLink', () => {
  it('opens web links like chat links and mail links outside', () => {
    openPdfLink('https://example.com/launch', { shiftKey: false })
    expect(links.openLinkFromGesture).toHaveBeenCalledWith('https://example.com/launch', {
      shiftKey: false,
    })
    openPdfLink('mailto:test@example.com', { shiftKey: false })
    expect(links.openLinkInAside).toHaveBeenCalledWith('mailto:test@example.com')
  })

  it('ignores every other kind of link', () => {
    for (const href of ['javascript:alert(1)', 'file:///etc/passwd', 'maru-artifact://x', '']) {
      openPdfLink(href, { shiftKey: false })
    }
    expect(links.openLinkFromGesture).not.toHaveBeenCalled()
    expect(links.openLinkInAside).not.toHaveBeenCalled()
  })
})
