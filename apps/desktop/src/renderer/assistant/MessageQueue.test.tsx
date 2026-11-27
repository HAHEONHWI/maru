// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setCurrentLanguage } from '../../shared/i18n'
import { MessageQueue } from './MessageQueue'
import { createMessageQueueStore } from './messageQueueModel'
import { UiProvider } from './ui'

afterEach(cleanup)

describe('MessageQueue', () => {
  const sessionKey = 'agent:research:main'
  let store: ReturnType<typeof createMessageQueueStore>

  beforeEach(() => {
    window.localStorage.clear()
    store = createMessageQueueStore()
    store.enqueue(sessionKey, 'First follow-up')
    store.enqueue(sessionKey, 'Second follow-up')
  })

  afterEach(() => {
    window.localStorage.clear()
  })

  function renderQueue(onSendNow = vi.fn()) {
    render(<MessageQueue sessionKey={sessionKey} store={store} onSendNow={onSendNow} />, {
      wrapper: ({ children }) => <UiProvider container={null}>{children}</UiProvider>,
    })
    return onSendNow
  }

  function clickNamed(name: string, index = 0) {
    const buttons = screen.getAllByRole('button', { name })
    const button = buttons[index]
    if (!button) throw new Error(`missing button ${name} at ${index}`)
    fireEvent.click(button)
  }

  function textbox(index = 0) {
    return screen.getByRole('textbox', { name: `Edit queued message ${index + 1}` })
  }

  function startEditing(index = 0) {
    fireEvent.click(screen.getByRole('button', { name: `Edit queued message ${index + 1}` }))
    return textbox(index) as HTMLTextAreaElement
  }

  function texts() {
    return store.get(sessionKey).map((item) => item.text)
  }

  it('lists queued messages as read-only text until edited', () => {
    renderQueue()
    expect(screen.getByText('2 queued')).toBeTruthy()
    const list = screen.getByRole('listbox', { name: 'Message queue' })
    const first = within(list).getByRole('textbox', { name: 'Edit queued message 1' })
    expect(first.hasAttribute('readonly')).toBe(true)
    expect(first.getAttribute('data-editing')).toBeNull()
  })

  it('enters edit mode from the pencil with focus and the caret at the end', () => {
    renderQueue()
    const first = startEditing()
    expect(first.hasAttribute('readonly')).toBe(false)
    expect(first.getAttribute('data-editing')).toBe('true')
    expect(document.activeElement).toBe(first)
    expect(first.selectionStart).toBe('First follow-up'.length)
    expect(first.selectionEnd).toBe('First follow-up'.length)
  })

  it('enters edit mode when the text is clicked', () => {
    renderQueue()
    const second = textbox(1) as HTMLTextAreaElement
    fireEvent.click(second)
    expect(second.hasAttribute('readonly')).toBe(false)
    expect(document.activeElement).toBe(second)
    expect(second.selectionStart).toBe('Second follow-up'.length)
  })

  it('commits on Enter and leaves edit mode', () => {
    renderQueue()
    const first = startEditing()
    fireEvent.change(first, { target: { value: 'Revised first' } })
    expect(texts()[0]).toBe('First follow-up')
    fireEvent.keyDown(first, { key: 'Enter' })
    expect(texts()).toEqual(['Revised first', 'Second follow-up'])
    expect(first.hasAttribute('readonly')).toBe(true)
    expect(document.activeElement).toBe(
      screen.getByRole('option', { name: 'Queued message 1 of 2' }),
    )
  })

  it('keeps editing on Shift+Enter so a newline can be typed', () => {
    renderQueue()
    const first = startEditing()
    const shiftEnter = fireEvent.keyDown(first, { key: 'Enter', shiftKey: true })
    expect(shiftEnter).toBe(true)
    fireEvent.change(first, { target: { value: 'Line one\nLine two' } })
    expect(first.hasAttribute('readonly')).toBe(false)
    fireEvent.keyDown(first, { key: 'Enter' })
    expect(texts()[0]).toBe('Line one\nLine two')
  })

  it('does not commit on Enter while an IME composition is open', () => {
    renderQueue()
    const first = startEditing()
    fireEvent.change(first, { target: { value: '수정' } })
    fireEvent.keyDown(first, { key: 'Enter', isComposing: true })
    expect(texts()[0]).toBe('First follow-up')
    expect(first.hasAttribute('readonly')).toBe(false)
  })

  it('reverts on Escape and leaves edit mode', () => {
    renderQueue()
    const onWindowKey = vi.fn()
    window.addEventListener('keydown', onWindowKey)
    const first = startEditing()
    fireEvent.change(first, { target: { value: 'Discarded' } })
    fireEvent.keyDown(first, { key: 'Escape' })
    window.removeEventListener('keydown', onWindowKey)
    expect(onWindowKey).not.toHaveBeenCalled()
    expect(texts()[0]).toBe('First follow-up')
    expect(first.value).toBe('First follow-up')
    expect(first.hasAttribute('readonly')).toBe(true)
  })

  it('commits on blur', () => {
    renderQueue()
    const first = startEditing()
    fireEvent.change(first, { target: { value: 'Blurred edit' } })
    fireEvent.blur(first)
    expect(texts()[0]).toBe('Blurred edit')
    expect(first.hasAttribute('readonly')).toBe(true)
  })

  it('keeps the previous text when the edit is empty or whitespace', () => {
    renderQueue()
    const first = startEditing()
    fireEvent.change(first, { target: { value: '   \n ' } })
    fireEvent.keyDown(first, { key: 'Enter' })
    expect(texts()).toEqual(['First follow-up', 'Second follow-up'])
    expect(first.value).toBe('First follow-up')
    const again = startEditing()
    fireEvent.change(again, { target: { value: '' } })
    fireEvent.blur(again)
    expect(texts()).toEqual(['First follow-up', 'Second follow-up'])
  })

  it('does not treat Delete in the editor as removing the row', () => {
    renderQueue()
    const first = startEditing()
    fireEvent.keyDown(first, { key: 'Backspace' })
    fireEvent.keyDown(first, { key: 'ArrowDown' })
    expect(texts()).toEqual(['First follow-up', 'Second follow-up'])
  })

  it('reorders with Move down / Move up and removes items', () => {
    renderQueue()
    clickNamed('Move down', 0)
    expect(store.get(sessionKey).map((item) => item.text)).toEqual([
      'Second follow-up',
      'First follow-up',
    ])
    clickNamed('Move up', 1)
    expect(store.get(sessionKey).map((item) => item.text)).toEqual([
      'First follow-up',
      'Second follow-up',
    ])
    clickNamed('Remove from queue', 0)
    expect(store.get(sessionKey).map((item) => item.text)).toEqual(['Second follow-up'])
  })

  it('reorders by dragging the handle onto another row', () => {
    renderQueue()
    const handle = screen.getByRole('button', { name: 'Reorder queued message 1' })
    const target = screen.getByRole('option', { name: 'Queued message 2 of 2' })
    const dataTransfer = { setData: vi.fn(), effectAllowed: '', dropEffect: '' }
    fireEvent.dragStart(handle, { dataTransfer })
    fireEvent.dragOver(target, { dataTransfer })
    fireEvent.drop(target, { dataTransfer })
    expect(texts()).toEqual(['Second follow-up', 'First follow-up'])
  })

  it('keeps Send now and Remove working after an edit', () => {
    const onSendNow = renderQueue()
    const first = startEditing()
    fireEvent.change(first, { target: { value: 'Edited then sent' } })
    fireEvent.keyDown(first, { key: 'Enter' })
    const firstId = store.get(sessionKey)[0]?.id
    clickNamed('Send now', 0)
    expect(onSendNow).toHaveBeenCalledExactlyOnceWith(firstId)
    clickNamed('Remove from queue', 1)
    expect(texts()).toEqual(['Edited then sent'])
  })

  it('reorders with arrow keys and calls Send now', () => {
    const onSendNow = renderQueue()
    const firstId = store.get(sessionKey)[0]?.id
    expect(firstId).toBeTruthy()
    const row = screen.getByRole('option', { name: 'Queued message 1 of 2' })
    fireEvent.keyDown(row, { key: 'ArrowDown' })
    expect(store.get(sessionKey).map((item) => item.text)).toEqual([
      'Second follow-up',
      'First follow-up',
    ])
    clickNamed('Send now', 1)
    expect(onSendNow).toHaveBeenCalledExactlyOnceWith(firstId)
  })

  it('hides when the queue is empty', () => {
    store.takeNext(sessionKey)
    store.takeNext(sessionKey)
    const { container } = render(
      <MessageQueue sessionKey={sessionKey} store={store} onSendNow={vi.fn()} />,
      { wrapper: ({ children }) => <UiProvider container={null}>{children}</UiProvider> },
    )
    expect(container.querySelector('[data-testid="message-queue"]')).toBeNull()
  })

  describe('in Korean', () => {
    beforeEach(() => setCurrentLanguage('ko', ['ko-KR']))
    afterEach(() => setCurrentLanguage('en', ['en-US']))

    it('shows the queue in Korean', () => {
      renderQueue()
      expect(screen.getByText('2개 대기 중')).toBeTruthy()
      expect(screen.getAllByRole('button', { name: '지금 보내기' })).toHaveLength(2)
      expect(screen.getByRole('listbox', { name: '메시지 대기열' })).toBeTruthy()
    })
  })
})
