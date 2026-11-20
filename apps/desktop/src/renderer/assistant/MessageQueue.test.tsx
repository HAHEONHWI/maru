// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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

  it('lists queued messages and edits text in place', () => {
    renderQueue()
    expect(screen.getByText('2 queued')).toBeTruthy()
    const list = screen.getByRole('listbox', { name: 'Message queue' })
    const first = within(list).getByLabelText('Edit queued message 1')
    fireEvent.change(first, { target: { value: 'Revised first' } })
    expect(store.get(sessionKey)[0]?.text).toBe('Revised first')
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
    expect(store.get(sessionKey).map((item) => item.text)).toEqual([
      'Second follow-up',
      'First follow-up',
    ])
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
})
