import { describe, expect, it } from 'vitest'
import { desktopPaneTitle, desktopViewUrl, isDesktopRef } from './linux-desktop'

describe('linux desktop refs', () => {
  it('builds a loopback page URL and leaves an ssh reach empty', () => {
    expect(isDesktopRef('desktop:bot-1')).toBe(true)
    expect(isDesktopRef('https://example.com')).toBe(false)
    expect(desktopPaneTitle('desktop:bot-1')).toBe('bot-1')
    expect(desktopViewUrl('ws://127.0.0.1:8787', '/desktop/bot-1/view/?token=abc')).toBe(
      'http://127.0.0.1:8787/desktop/bot-1/view/?token=abc',
    )
    expect(desktopViewUrl('ssh://desktop.example:22', '/desktop/bot-1/view/?token=abc')).toBe('')
  })
})
