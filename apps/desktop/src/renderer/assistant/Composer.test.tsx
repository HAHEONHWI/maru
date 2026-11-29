// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MAX_ATTACHMENT_BYTES } from '../../shared/assistant'
import { Composer, type ComposerHandle, type ComposerIntent } from './Composer'
import { composerDrafts } from './composerDrafts'
import { UiProvider } from './ui'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function renderComposer({ running = false } = {}) {
  const onSend = vi.fn()
  const onAbort = vi.fn()
  const handle = createRef<ComposerHandle>()
  render(
    <Composer
      ref={handle}
      placeholder="Message Research"
      running={running}
      disabled={false}
      onSend={onSend}
      onAbort={onAbort}
    />,
    { wrapper: ({ children }) => <UiProvider container={null}>{children}</UiProvider> },
  )
  const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message Research' })
  return { onSend, onAbort, input, handle }
}

function setComposerValue(input: HTMLTextAreaElement, value: string, cursor = value.length) {
  fireEvent.change(input, { target: { value } })
  input.setSelectionRange(cursor, cursor)
}

function fileOfSize(name: string, size: number): File {
  const file = new File(['x'], name, { type: 'application/pdf' })
  Object.defineProperty(file, 'size', { value: size })
  return file
}

describe('Composer', () => {
  it('sends on Enter, keeps Shift+Enter for a new line on plain text, and clears the draft', () => {
    const { onSend, input } = renderComposer()
    fireEvent.change(input, { target: { value: 'Summarize this' } })

    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    expect(onSend).not.toHaveBeenCalled()
    expect(input.value).toBe('Summarize this')

    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSend).toHaveBeenCalledExactlyOnceWith('Summarize this', [])
    expect(input.value).toBe('')
  })

  it('continues numbered and bulleted lists on Shift+Enter without sending', () => {
    const { onSend, input } = renderComposer()
    setComposerValue(input, '1. text')
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    expect(onSend).not.toHaveBeenCalled()
    expect(input.value).toBe('1. text\n2. ')

    setComposerValue(input, '- item')
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    expect(input.value).toBe('- item\n- ')
  })

  it('exits a list on Shift+Enter when the item is empty', () => {
    const { onSend, input } = renderComposer()
    setComposerValue(input, '1. foo\n2. ')
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    expect(onSend).not.toHaveBeenCalled()
    expect(input.value).toBe('1. foo\n')
  })

  it('ignores Shift+Enter list handling while IME is composing', () => {
    const { input } = renderComposer()
    setComposerValue(input, '1. 한글')
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true, isComposing: true })
    expect(input.value).toBe('1. 한글')
  })

  it('applies list continue through insertText so undo stays one step', () => {
    const exec = vi.fn((command: string, _ui?: boolean, value?: string) => {
      if (command !== 'insertText') return false
      const el = document.activeElement as HTMLTextAreaElement
      const start = el.selectionStart
      const end = el.selectionEnd
      const text = typeof value === 'string' ? value : ''
      el.value = el.value.slice(0, start) + text + el.value.slice(end)
      el.setSelectionRange(start + text.length, start + text.length)
      el.dispatchEvent(
        new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }),
      )
      return true
    })
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      writable: true,
      value: exec,
    })

    const { input } = renderComposer()
    setComposerValue(input, '1. text')
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })

    expect(exec).toHaveBeenCalledWith('insertText', false, '\n2. ')
    expect(input.value).toBe('1. text\n2. ')
  })

  it('does not send an empty message', () => {
    const { onSend, input } = renderComposer()
    fireEvent.change(input, { target: { value: '   ' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSend).not.toHaveBeenCalled()
  })

  it('fills the draft from a handle, keeping what the user already typed', () => {
    const { onSend, input, handle } = renderComposer()
    setComposerValue(input, 'why is this broken?')

    act(() => handle.current?.setText('The page "Page" reported 1 error.\n1. boom'))

    expect(input.value).toBe('why is this broken?\n\nThe page "Page" reported 1 error.\n1. boom')
    expect(onSend).not.toHaveBeenCalled()
  })

  it('keeps what was typed after the handle was taken', () => {
    const { onSend, input, handle } = renderComposer()
    const taken = handle.current
    setComposerValue(input, 'typed later')

    act(() => taken?.setText('The page "Page" reported 1 error.'))

    expect(input.value).toBe('typed later\n\nThe page "Page" reported 1 error.')
    expect(onSend).not.toHaveBeenCalled()
  })

  it('fills an empty draft with the report alone and focuses the textarea', () => {
    const { onSend, input, handle } = renderComposer()
    setComposerValue(input, '   ')

    act(() => handle.current?.setText('The page "Page" reported 1 error.'))

    expect(input.value).toBe('The page "Page" reported 1 error.')
    expect(document.activeElement).toBe(input)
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

  it('moves focus to the end of the draft after a file is attached by picker, paste, or drop', () => {
    const { input, handle } = renderComposer()
    const focus = vi.spyOn(input, 'focus')
    const attachAndExpectFocus = (attach: () => void) => {
      setComposerValue(input, 'See the attached', 0)
      input.blur()
      attach()
      expect(document.activeElement).toBe(input)
      expect(input.selectionStart).toBe('See the attached'.length)
      expect(input.selectionEnd).toBe('See the attached'.length)
      expect(focus).toHaveBeenLastCalledWith({ preventScroll: true })
    }

    attachAndExpectFocus(() =>
      fireEvent.change(screen.getByTestId('composer-file-input'), {
        target: { files: [fileOfSize('picked.pdf', 10)] },
      }),
    )
    attachAndExpectFocus(() =>
      fireEvent.paste(input, { clipboardData: { files: [fileOfSize('pasted.pdf', 10)] } }),
    )
    attachAndExpectFocus(() => act(() => handle.current?.addFiles([fileOfSize('dropped.pdf', 10)])))

    const chips = within(screen.getByRole('list', { name: 'Files to send' }))
    expect(chips.getByText('picked.pdf')).toBeTruthy()
    expect(chips.getByText('pasted.pdf')).toBeTruthy()
    expect(chips.getByText('dropped.pdf')).toBeTruthy()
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

  it('shows a thumbnail for screenshot files even when the mime type is empty', () => {
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:screenshot')
    renderComposer()
    const shot = new File([new Uint8Array([1, 2, 3, 4])], 'Screenshot desk.png', { type: '' })
    Object.defineProperty(shot, 'size', { value: 1_300_000 })
    fireEvent.change(screen.getByTestId('composer-file-input'), {
      target: { files: [shot] },
    })
    const list = screen.getByRole('list', { name: 'Files to send' })
    expect(within(list).getByRole('img', { name: 'Screenshot desk.png' })).toBeTruthy()
    expect(within(list).queryByRole('button', { name: 'Open Screenshot desk.png' })).toBeTruthy()
    expect(create).toHaveBeenCalledOnce()
    create.mockRestore()
  })

  it('revokes the object URL when a pending image is removed', () => {
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:pending-photo')
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    renderComposer()
    const photo = new File([new Uint8Array([1, 2, 3, 4])], 'photo.png', { type: 'image/png' })
    fireEvent.change(screen.getByTestId('composer-file-input'), {
      target: { files: [photo] },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Remove photo.png' }))
    expect(revoke).toHaveBeenCalledWith('blob:pending-photo')
    create.mockRestore()
    revoke.mockRestore()
  })

  it('revokes the object URL when a pending image is sent', () => {
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sent-photo')
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    const { onSend } = renderComposer()
    const photo = new File([new Uint8Array([1, 2, 3, 4])], 'photo.png', { type: 'image/png' })
    fireEvent.change(screen.getByTestId('composer-file-input'), {
      target: { files: [photo] },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(onSend).toHaveBeenCalledExactlyOnceWith('', [photo])
    expect(revoke).toHaveBeenCalledWith('blob:sent-photo')
    expect(screen.queryByRole('list', { name: 'Files to send' })).toBeNull()
    create.mockRestore()
    revoke.mockRestore()
  })

  it('shows only Stop until a running chat has a follow-up to queue', () => {
    const { onAbort, onSend, input } = renderComposer({ running: true })
    expect(screen.queryByRole('button', { name: 'Queue message' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    expect(onAbort).toHaveBeenCalledOnce()

    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSend).not.toHaveBeenCalled()

    fireEvent.change(input, { target: { value: 'Follow up' } })
    expect(screen.getByRole('button', { name: 'Queue message' })).toHaveProperty('disabled', false)
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSend).toHaveBeenCalledExactlyOnceWith('Follow up', [])
    expect(screen.queryByRole('button', { name: 'Queue message' })).toBeNull()
  })

  it('shows Queue for attachments without text during a running chat', () => {
    const { onSend } = renderComposer({ running: true })
    const file = new File(['Follow up'], 'notes.txt', { type: 'text/plain' })
    fireEvent.change(screen.getByTestId('composer-file-input'), { target: { files: [file] } })

    fireEvent.click(screen.getByRole('button', { name: 'Queue message' }))
    expect(onSend).toHaveBeenCalledExactlyOnceWith('', [file])
    expect(screen.queryByRole('button', { name: 'Queue message' })).toBeNull()
  })

  it('shows a compact reply strip, clears it with Esc, and keeps focus in the textarea', () => {
    const onCancelIntent = vi.fn()
    const onSend = vi.fn()
    const onAbort = vi.fn()
    render(
      <Composer
        placeholder="Message Research"
        running={false}
        disabled={false}
        onSend={onSend}
        onAbort={onAbort}
        intent={{
          kind: 'reply',
          id: 'm2',
          sender: 'Chief',
          quote: 'Here is the plan for the week.',
        }}
        onCancelIntent={onCancelIntent}
      />,
      { wrapper: ({ children }) => <UiProvider container={null}>{children}</UiProvider> },
    )
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message Research' })
    const strip = screen.getByRole('status', { name: 'Replying to Chief' })
    expect(within(strip).getByText('Replying to Chief')).toBeTruthy()
    expect(within(strip).getByText('Here is the plan for the week.')).toBeTruthy()
    expect(document.activeElement).toBe(input)

    fireEvent.keyDown(input, { key: 'Escape' })
    expect(onCancelIntent).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(input)
  })

  it('clears the reply strip with × and keeps focus in the textarea', () => {
    const onCancelIntent = vi.fn()
    render(
      <Composer
        placeholder="Message Research"
        running={false}
        disabled={false}
        onSend={vi.fn()}
        onAbort={vi.fn()}
        intent={{
          kind: 'reply',
          id: 'm2',
          sender: 'Chief',
          quote: 'Here is the plan for the week.',
        }}
        onCancelIntent={onCancelIntent}
      />,
      { wrapper: ({ children }) => <UiProvider container={null}>{children}</UiProvider> },
    )
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message Research' })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel reply (Esc)' }))
    expect(onCancelIntent).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(input)
  })

  it('opens the file picker from + with no New topic menu or Cmd+Shift+N', () => {
    render(
      <Composer
        placeholder="Message Research"
        running={false}
        disabled={false}
        onSend={vi.fn()}
        onAbort={vi.fn()}
      />,
      { wrapper: ({ children }) => <UiProvider container={document.body}>{children}</UiProvider> },
    )
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message Research' })
    expect(fireEvent.keyDown(input, { key: 'N', metaKey: true, shiftKey: true })).toBe(true)
    expect(screen.queryByRole('button', { name: 'Attach or new topic' })).toBeNull()
    const picker = document.querySelector<HTMLInputElement>('input[type="file"]')
    const click = vi.spyOn(picker as HTMLInputElement, 'click').mockImplementation(() => undefined)
    fireEvent.click(screen.getByRole('button', { name: 'Attach files' }))
    expect(click).toHaveBeenCalledOnce()
    expect(screen.queryByRole('menuitem')).toBeNull()
  })
})

describe('Composer drafts', () => {
  afterEach(() => {
    composerDrafts.reset()
    localStorage.clear()
  })

  function renderKeyed(draftKey: string, intent: ComposerIntent | null = null) {
    const onSend = vi.fn()
    const props = {
      placeholder: 'Message Research',
      running: false,
      disabled: false,
      onSend,
      onAbort: () => undefined,
    }
    const view = render(<Composer {...props} draftKey={draftKey} intent={intent} />, {
      wrapper: ({ children }) => <UiProvider container={null}>{children}</UiProvider>,
    })
    const input = () =>
      screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message Research' })
    const rerender = (key: string, nextIntent: ComposerIntent | null = null) =>
      view.rerender(<Composer {...props} draftKey={key} intent={nextIntent} />)
    return { input, rerender, onSend, unmount: view.unmount }
  }

  it('keeps unsent text per conversation across a remount and a bot switch', () => {
    const first = renderKeyed('chat:agent:research:main')
    fireEvent.change(first.input(), { target: { value: 'for research' } })
    first.rerender('chat:agent:writer:main')
    expect(first.input().value).toBe('')
    fireEvent.change(first.input(), { target: { value: 'for writer' } })
    first.rerender('chat:agent:research:main')
    expect(first.input().value).toBe('for research')
    first.unmount()

    const again = renderKeyed('chat:agent:writer:main')
    expect(again.input().value).toBe('for writer')
  })

  it('clears the stored draft on send', () => {
    const view = renderKeyed('chat:a')
    fireEvent.change(view.input(), { target: { value: 'hello' } })
    fireEvent.keyDown(view.input(), { key: 'Enter' })
    expect(view.onSend).toHaveBeenCalledWith('hello', [])
    expect(composerDrafts.get('chat:a')).toBe('')
  })

  it('editing a sent message does not overwrite the draft, and cancel brings it back', () => {
    const view = renderKeyed('chat:a')
    fireEvent.change(view.input(), { target: { value: 'my draft' } })
    view.rerender('chat:a', { kind: 'edit', id: 'm1', text: 'old message' })
    expect(view.input().value).toBe('old message')
    fireEvent.change(view.input(), { target: { value: 'old message, fixed' } })
    expect(composerDrafts.get('chat:a')).toBe('my draft')
    fireEvent.keyDown(view.input(), { key: 'Escape' })
    expect(view.input().value).toBe('my draft')
  })
})
