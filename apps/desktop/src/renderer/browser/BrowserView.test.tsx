/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { UiProvider } from '../assistant/ui'
import { BrowserView } from './BrowserView'

afterEach(() => cleanup())

function renderView(ui: ReactElement) {
  return render(<UiProvider container={document.body}>{ui}</UiProvider>)
}

describe('BrowserView', () => {
  it('renders address, nav controls, and suggestions from history', () => {
    renderView(
      <BrowserView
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
    const { container } = renderView(<BrowserView src="https://example.com/" />)
    const guest = container.querySelector('webview')
    expect(guest).toBeTruthy()
    fireEvent(guest as Element, new Event('crashed'))
    expect(screen.getByText('This page stopped.')).toBeTruthy()
    expect(screen.getByText('Reload')).toBeTruthy()
  })

  it('shows a download row with progress', () => {
    renderView(
      <BrowserView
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
})
