/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { UiProvider } from '../assistant/ui'
import { BrowserView } from './BrowserView'
import { resetGuestRegistry } from './guestRegistry'

beforeEach(() => {
  resetGuestRegistry()
  const original = document.createElement.bind(document)
  vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
    if (tag === 'webview') {
      const el = original('div')
      el.className = 'browser-view-guest'
      Object.assign(el, {
        src: '',
        getWebContentsId: () => 7,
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
  cleanup()
  resetGuestRegistry()
  vi.restoreAllMocks()
})

function renderView(ui: ReactElement) {
  return render(<UiProvider container={document.body}>{ui}</UiProvider>)
}

describe('BrowserView', () => {
  it('renders address, nav controls, and suggestions from history', () => {
    renderView(
      <BrowserView
        paneId="pane-1"
        history={[
          {
            url: 'https://example.com/',
            title: 'Example',
            lastVisit: 2,
            visitCount: 3,
          },
        ]}
        asideLabel="Open in Safari"
        onClose={vi.fn()}
      />,
    )

    expect(screen.getByLabelText('Address')).toBeTruthy()
    expect(screen.getByLabelText('Back')).toBeTruthy()
    expect(screen.getByLabelText('Forward')).toBeTruthy()
    expect(screen.getByLabelText('Reload')).toBeTruthy()
    expect(screen.getByLabelText('Open in Safari')).toBeTruthy()
    expect(screen.getByLabelText('Close')).toBeTruthy()

    const address = screen.getByLabelText('Address')
    fireEvent.focus(address)
    expect(screen.getByText('Example')).toBeTruthy()
    expect(screen.getByText('https://example.com/')).toBeTruthy()
  })

  it('shows the crash recovery state', () => {
    const { container } = renderView(<BrowserView paneId="pane-crash" src="https://example.com/" />)
    const guest = container.querySelector('.browser-view-guest')
    expect(guest).toBeTruthy()
    fireEvent(guest as Element, new Event('crashed'))
    expect(screen.getByText('This page stopped.')).toBeTruthy()
    expect(screen.getByText('Reload')).toBeTruthy()
  })

  it('shows a download row with progress', () => {
    renderView(
      <BrowserView
        paneId="pane-dl"
        downloads={[
          {
            id: 'dl-1',
            fileName: 'report.pdf',
            savePath: '/tmp/report.pdf',
            receivedBytes: 50,
            totalBytes: 100,
            state: 'progressing',
          },
        ]}
        onDismissDownload={vi.fn()}
      />,
    )
    expect(screen.getByText('report.pdf')).toBeTruthy()
    expect(screen.getByText('50%')).toBeTruthy()
  })

  it('shows Dock back and hides Maximize when popped out', () => {
    const onDockBack = vi.fn()
    renderView(
      <BrowserView
        paneId="pane-pop"
        poppedOut
        onDockBack={onDockBack}
        onMaximize={vi.fn()}
        onClose={vi.fn()}
      />,
    )
    expect(screen.getByLabelText('Dock back')).toBeTruthy()
    expect(screen.queryByLabelText('Maximize')).toBeNull()
    expect(screen.queryByLabelText('Pop out')).toBeNull()
    fireEvent.click(screen.getByLabelText('Dock back'))
    expect(onDockBack).toHaveBeenCalledTimes(1)
  })
})
