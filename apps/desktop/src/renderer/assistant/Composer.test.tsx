// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MAX_ATTACHMENT_BYTES } from '../../shared/assistant'
import { Composer } from './Composer'
import { UiProvider } from './ui'

afterEach(cleanup)

function renderComposer({ running = false } = {}) {
  const onSend = vi.fn()
  const onAbort = vi.fn()
  render(
    <Composer
      placeholder="Message Research"
      running={running}
      disabled={false}
      onSend={onSend}
      onAbort={onAbort}
    />,
    { wrapper: ({ children }) => <UiProvider container={null}>{children}</UiProvider> },
  )
  const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message Research' })
  return { onSend, onAbort, input }
}

function fileOfSize(name: string, size: number): File {
  const file = new File(['x'], name, { type: 'application/pdf' })
  Object.defineProperty(file, 'size', { value: size })
  return file
}

describe('Composer', () => {
  it('sends on Enter, keeps Shift+Enter for a new line, and clears the draft', () => {
    const { onSend, input } = renderComposer()
    fireEvent.change(input, { target: { value: 'Summarize this' } })

    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    expect(onSend).not.toHaveBeenCalled()

    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSend).toHaveBeenCalledExactlyOnceWith('Summarize this', [])
    expect(input.value).toBe('')
  })

  it('does not send an empty message', () => {
    const { onSend, input } = renderComposer()
    fireEvent.change(input, { target: { value: '   ' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSend).not.toHaveBeenCalled()
  })

  it('rejects files over 20 MB with an inline error and keeps the rest', () => {
    const { onSend } = renderComposer()
    const tooLarge = fileOfSize('scan.pdf', MAX_ATTACHMENT_BYTES + 1)
    const atLimit = fileOfSize('notes.pdf', MAX_ATTACHMENT_BYTES)

    fireEvent.change(screen.getByTestId('composer-file-input'), {
      target: { files: [tooLarge, atLimit] },
    })

    expect(screen.getByRole('alert').textContent).toContain('scan.pdf')
    const chips = within(screen.getByRole('list', { name: 'Files to send' }))
    expect(chips.queryByText('scan.pdf')).toBeNull()
    expect(chips.getByText('notes.pdf')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(onSend).toHaveBeenCalledExactlyOnceWith('', [atLimit])
  })

  it('shows a removable thumbnail for pending image files under 20 MB', () => {
    renderComposer()
    const photo = new File([new Uint8Array([1, 2, 3, 4])], 'photo.png', { type: 'image/png' })
    fireEvent.change(screen.getByTestId('composer-file-input'), {
      target: { files: [photo] },
    })
    const list = screen.getByRole('list', { name: 'Files to send' })
    expect(within(list).getByRole('button', { name: 'Open photo.png' })).toBeTruthy()
    expect(within(list).getByRole('img', { name: 'photo.png' })).toBeTruthy()
    fireEvent.click(within(list).getByRole('button', { name: 'Remove photo.png' }))
    expect(screen.queryByRole('list', { name: 'Files to send' })).toBeNull()
  })

  it('keeps Queue next to Stop while a run is active, and Stop aborts', () => {
    const { onAbort, onSend, input } = renderComposer({ running: true })
    expect(screen.getByRole('button', { name: 'Queue message' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    expect(onAbort).toHaveBeenCalledOnce()

    fireEvent.change(input, { target: { value: 'Follow up' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSend).toHaveBeenCalledExactlyOnceWith('Follow up', [])
  })
})
