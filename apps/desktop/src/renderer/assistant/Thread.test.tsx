// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Message, Run } from '../../shared/assistant'
import { AssistantContext, type AssistantEnvironment } from './context'
import type { AssistantState, AssistantStore } from './store'
import { Thread, type ThreadItem } from './Thread'
import type { MessageActions } from './thread-context'
import { UiProvider } from './ui'

function stubEnvironment(): AssistantEnvironment {
  const state = {
    index: {
      agents: [],
      sessions: [],
      connection: { kind: 'connected' },
      routines: [],
    },
  } as unknown as AssistantState
  const store = {
    getState: () => state,
    subscribe: () => () => undefined,
  } as unknown as AssistantStore
  return { store } as AssistantEnvironment
}

type ScrollBox = HTMLElement & {
  _scrollTop: number
  _scrollHeight: number
  _clientHeight: number
}

afterEach(cleanup)

const NOW = Date.UTC(2026, 10, 17, 12, 0, 0)

function message(id: string, role: Message['role'], text: string): Message {
  return {
    id,
    role,
    text,
    timestamp: NOW,
    attachments: [],
    error: false,
    tool: null,
  }
}

function run(draft: string): Run {
  return {
    runId: 'run-1',
    sessionKey: 'agent:test:main',
    agentId: 'test',
    state: 'running',
    startedAt: NOW,
    endedAt: null,
    progress: 'Writing…',
    draft,
    error: null,
    steps: [],
  }
}

function bubble(id: string, role: Message['role'], text: string): ThreadItem {
  return {
    kind: 'bubble',
    key: id,
    message: message(id, role, text),
    delivery: { state: 'delivered' },
  }
}

function streaming(draft: string): ThreadItem {
  return { kind: 'streaming-run', key: 'stream', run: run(draft) }
}

function scrollerBox(): ScrollBox {
  const scroller = document.querySelector('.thread-scroll')
  if (!(scroller instanceof HTMLElement)) throw new Error('missing thread-scroll')
  return scroller as ScrollBox
}

function renderThread(items: ThreadItem[]) {
  const environment = stubEnvironment()
  const tree = (next: ThreadItem[]) => (
    <AssistantContext.Provider value={environment}>
      <UiProvider container={null}>
        <Thread items={next} label="Conversation" />
      </UiProvider>
    </AssistantContext.Provider>
  )
  const view = render(tree(items))
  const box = scrollerBox()
  return {
    ...view,
    box,
    rerenderItems: (next: ThreadItem[]) => view.rerender(tree(next)),
  }
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0)
    return 0
  })

  Object.defineProperty(HTMLElement.prototype, 'scrollTop', {
    configurable: true,
    get(this: ScrollBox) {
      return this._scrollTop ?? 0
    },
    set(this: ScrollBox, value: number) {
      this._scrollTop = value
    },
  })
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get(this: ScrollBox) {
      return this._scrollHeight ?? 2000
    },
  })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: ScrollBox) {
      return this._clientHeight ?? 400
    },
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Thread streaming focus', () => {
  it('does not move document.activeElement or set an active outline while the draft grows', () => {
    const start = [bubble('u1', 'user', 'Hello'), streaming('Hi')]
    const { rerenderItems } = renderThread(start)
    const before = document.activeElement

    act(() => {
      rerenderItems([bubble('u1', 'user', 'Hello'), streaming('Hi there')])
    })
    act(() => {
      rerenderItems([bubble('u1', 'user', 'Hello'), streaming('Hi there, still writing')])
    })
    expect(document.activeElement).toBe(before)
    expect(document.querySelector('.message:focus')).toBeNull()
    expect(document.querySelector('.message[data-active]:focus-visible')).toBeNull()

    act(() => {
      rerenderItems([bubble('u1', 'user', 'Hello'), bubble('a1', 'assistant', 'Hi there, done')])
    })
    expect(document.activeElement).toBe(before)
    expect(document.querySelector('.message:focus')).toBeNull()
    // The new reply becomes the roving tab stop, but that alone must not paint a ring.
    const reply = document.querySelector('[data-message-id="a1"]')
    expect(reply).toBeTruthy()
    expect(reply).toHaveProperty('tabIndex', 0)
    expect(reply?.hasAttribute('data-active')).toBe(true)
    expect(reply?.matches(':focus')).toBe(false)
  })
})

describe('Thread stick-to-bottom', () => {
  it('follows streaming growth while at the bottom, then pauses on wheel-away', () => {
    const { box, rerenderItems } = renderThread([bubble('u1', 'user', 'Hello'), streaming('Hi')])
    expect(box.scrollTop).toBe(box.scrollHeight)

    act(() => {
      rerenderItems([bubble('u1', 'user', 'Hello'), streaming('Hi there')])
    })
    expect(box.scrollTop).toBe(box.scrollHeight)

    box._scrollHeight = 2600
    fireEvent.wheel(box, { deltaY: -40 })
    expect(screen.getByRole('button', { name: /Jump to latest/i })).toBeTruthy()

    const pausedTop = 100
    box._scrollTop = pausedTop
    act(() => {
      rerenderItems([bubble('u1', 'user', 'Hello'), streaming('Hi there, friend')])
    })
    expect(box.scrollTop).toBe(pausedTop)
    expect(screen.getByRole('button', { name: /Jump to latest/i })).toBeTruthy()
    expect(screen.getByText('New messages')).toBeTruthy()
  })

  it('resumes follow when Jump to latest is pressed', () => {
    const { box, rerenderItems } = renderThread([bubble('u1', 'user', 'Hello'), streaming('Draft')])
    fireEvent.wheel(box, { deltaY: -20 })
    box._scrollTop = 50
    box._scrollHeight = 3000
    act(() => {
      rerenderItems([bubble('u1', 'user', 'Hello'), streaming('Draft grew')])
    })
    expect(box.scrollTop).toBe(50)

    fireEvent.click(screen.getByRole('button', { name: /Jump to latest/i }))
    expect(box.scrollTop).toBe(box.scrollHeight)
    expect(screen.queryByRole('button', { name: /Jump to latest/i })).toBeNull()
  })

  it('scrolls to the bottom and resumes when the user sends another message', () => {
    const { box, rerenderItems } = renderThread([
      bubble('u1', 'user', 'Hello'),
      streaming('Still going'),
    ])
    fireEvent.wheel(box, { deltaY: -30 })
    box._scrollTop = 80
    expect(screen.getByRole('button', { name: /Jump to latest/i })).toBeTruthy()

    act(() => {
      rerenderItems([
        bubble('u1', 'user', 'Hello'),
        bubble('a1', 'assistant', 'First reply'),
        bubble('u2', 'user', 'And another thing'),
        streaming(''),
      ])
    })
    expect(box.scrollTop).toBe(box.scrollHeight)
    expect(screen.queryByRole('button', { name: /Jump to latest/i })).toBeNull()
  })
})

describe('Thread new-messages pill', () => {
  const NEW_COUNT = /^(New message|\d+ new messages)$/

  function pausedReading() {
    const start = [bubble('u1', 'user', 'Hello'), bubble('a0', 'assistant', 'Earlier reply')]
    const view = renderThread(start)
    fireEvent.wheel(view.box, { deltaY: -40 })
    view.box._scrollTop = 100
    return { ...view, start }
  }

  function messageElement(id: string): HTMLElement {
    const element = document.querySelector(`[data-message-id="${id}"]`)
    if (!(element instanceof HTMLElement)) throw new Error(`missing message ${id}`)
    return element
  }

  it('counts messages that arrive while the user reads above, without moving the view', () => {
    const { box, rerenderItems, start } = pausedReading()
    act(() => {
      rerenderItems([...start, bubble('a1', 'assistant', 'One')])
    })
    expect(screen.getByRole('button', { name: 'New message' })).toBeTruthy()

    act(() => {
      rerenderItems([...start, bubble('a1', 'assistant', 'One'), bubble('a2', 'assistant', 'Two')])
    })
    expect(screen.getByRole('button', { name: '2 new messages' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Jump to latest/i })).toBeNull()
    expect(box.scrollTop).toBe(100)
  })

  it('does not count a streaming draft growing or a message re-rendering', () => {
    const { rerenderItems, start } = pausedReading()
    act(() => {
      rerenderItems([...start, streaming('Hi')])
    })
    act(() => {
      rerenderItems([...start, streaming('Hi there, still writing')])
    })
    act(() => {
      rerenderItems([
        bubble('u1', 'user', 'Hello'),
        bubble('a0', 'assistant', 'Earlier reply, edited'),
        streaming('Hi there, still writing more'),
      ])
    })
    expect(screen.queryByRole('button', { name: NEW_COUNT })).toBeNull()
    expect(screen.getByRole('button', { name: /Jump to latest/i })).toBeTruthy()
  })

  it('scrolls the first new message into view and hides the pill on click', () => {
    const { box, rerenderItems, start } = pausedReading()
    act(() => {
      rerenderItems([...start, bubble('a1', 'assistant', 'One'), bubble('a2', 'assistant', 'Two')])
    })
    const scrollIntoView = vi.mocked(Element.prototype.scrollIntoView)
    scrollIntoView.mockClear()

    fireEvent.click(screen.getByRole('button', { name: '2 new messages' }))

    const first = messageElement('a1')
    expect(scrollIntoView.mock.contexts).toEqual([first])
    expect(scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: 'start' }))
    expect(document.activeElement).toBe(first)
    expect(box.scrollTop).toBe(100)
    expect(screen.queryByRole('button', { name: NEW_COUNT })).toBeNull()
    expect(screen.getByRole('button', { name: /Jump to latest/i })).toBeTruthy()
  })

  it('jumps without smooth scrolling when the user prefers reduced motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce') }))
    const { rerenderItems, start } = pausedReading()
    act(() => {
      rerenderItems([...start, bubble('a1', 'assistant', 'One')])
    })
    fireEvent.click(screen.getByRole('button', { name: 'New message' }))
    expect(Element.prototype.scrollIntoView).toHaveBeenLastCalledWith({
      block: 'start',
      behavior: 'auto',
    })
  })

  it('clears the count when the user scrolls back to the bottom', () => {
    const { box, rerenderItems, start } = pausedReading()
    act(() => {
      rerenderItems([...start, bubble('a1', 'assistant', 'One')])
    })
    expect(screen.getByRole('button', { name: 'New message' })).toBeTruthy()

    box._scrollTop = box.scrollHeight - box.clientHeight
    fireEvent.scroll(box)
    expect(screen.queryByRole('button', { name: NEW_COUNT })).toBeNull()
    expect(screen.queryByRole('button', { name: /Jump to latest/i })).toBeNull()
  })

  it('clears the count and follows again when the user sends', () => {
    const { box, rerenderItems, start } = pausedReading()
    act(() => {
      rerenderItems([...start, bubble('a1', 'assistant', 'One')])
    })
    act(() => {
      rerenderItems([
        ...start,
        bubble('a1', 'assistant', 'One'),
        bubble('u2', 'user', 'Thanks'),
        streaming(''),
      ])
    })
    expect(screen.queryByRole('button', { name: NEW_COUNT })).toBeNull()
    expect(box.scrollTop).toBe(box.scrollHeight)
  })

  it('never shows a count while following the bottom', () => {
    const { box, rerenderItems } = renderThread([bubble('u1', 'user', 'Hello')])
    act(() => {
      rerenderItems([bubble('u1', 'user', 'Hello'), bubble('a1', 'assistant', 'Hi')])
    })
    expect(screen.queryByRole('button', { name: NEW_COUNT })).toBeNull()
    expect(box.scrollTop).toBe(box.scrollHeight)
  })
})

describe('Thread following report', () => {
  function renderReporting(items: ThreadItem[]) {
    const reports: boolean[] = []
    render(
      <AssistantContext.Provider value={stubEnvironment()}>
        <UiProvider container={null}>
          <Thread
            items={items}
            label="Conversation"
            onFollowingChange={(following) => reports.push(following)}
          />
        </UiProvider>
      </AssistantContext.Provider>,
    )
    return { reports, box: scrollerBox() }
  }

  it('reports following at the bottom, paused on scroll away, and following again back at the bottom', () => {
    const { reports, box } = renderReporting([
      bubble('u1', 'user', 'Hello'),
      bubble('a1', 'assistant', 'Hi'),
    ])
    expect(reports.at(-1)).toBe(true)

    fireEvent.wheel(box, { deltaY: -40 })
    expect(reports.at(-1)).toBe(false)

    box._scrollTop = box.scrollHeight - box.clientHeight
    fireEvent.scroll(box)
    expect(reports.at(-1)).toBe(true)
  })

  it('reports not following when the chat opens at the NEW divider', () => {
    const { reports } = renderReporting([
      bubble('u1', 'user', 'Hello'),
      { kind: 'new-divider', key: 'new' },
      bubble('a1', 'assistant', 'Hi'),
    ])
    expect(reports.at(-1)).toBe(false)
  })
})

describe('Thread long history', () => {
  const rowCount = () => document.querySelectorAll('[data-message-id]').length
  // Chunks are sized from how long they take, so a busy test machine needs many small ones.
  const allRows = (count: number) =>
    waitFor(() => expect(rowCount()).toBe(count), { timeout: 20_000 })
  const long = (count: number) =>
    Array.from({ length: count }, (_, index) =>
      bubble(`m${index}`, index % 2 ? 'assistant' : 'user', `Message ${index}`),
    )

  it(
    'mounts the newest rows first, then the older ones, and stays at the bottom',
    { timeout: 30_000 },
    async () => {
      const { box } = renderThread(long(150))
      expect(rowCount()).toBe(60)
      expect(document.querySelector('[data-message-id="m149"]')).not.toBeNull()
      expect(document.querySelector('[data-message-id="m0"]')).toBeNull()
      expect(box.scrollTop).toBe(box.scrollHeight)

      await allRows(150)
      const ids = Array.from(document.querySelectorAll('[data-message-id]')).map(
        (element) => (element as HTMLElement).dataset.messageId,
      )
      expect(ids[0]).toBe('m0')
      expect(ids.at(-1)).toBe('m149')
      expect(box.scrollTop).toBe(box.scrollHeight)
    },
  )

  it(
    'keeps the reading position while older rows mount above it',
    { timeout: 30_000 },
    async () => {
      const { box } = renderThread(long(150))
      fireEvent.wheel(box, { deltaY: -40 })
      box._scrollTop = 300
      box._scrollHeight = 2000
      await allRows(150)
      // jsdom has no layout, so the height never grows and the position is left alone.
      expect(box.scrollTop).toBe(300)
    },
  )

  it('mounts every row at once when Home is pressed', () => {
    renderThread(long(150))
    const last = document.querySelector<HTMLElement>('[data-message-id="m149"]')
    if (!last) throw new Error('missing last message')
    last.focus()
    fireEvent.keyDown(last, { key: 'Home' })
    expect(rowCount()).toBe(150)
    expect(document.activeElement).toBe(document.querySelector('[data-message-id="m0"]'))
  })

  it('opens at a NEW divider that sits above the newest rows', () => {
    const items = long(150)
    items.splice(20, 0, { kind: 'new-divider', key: 'new' })
    renderThread(items)
    expect(document.querySelector('[data-divider="new"]')).not.toBeNull()
    expect(document.querySelector('[data-message-id="m16"]')).not.toBeNull()
    expect(document.querySelector('[data-message-id="m15"]')).toBeNull()
  })

  it('mounts a short thread in one go', () => {
    renderThread(long(60))
    expect(rowCount()).toBe(60)
  })
})

describe('Thread failed turn row', () => {
  function renderFailure(retry: boolean) {
    const retryFailed = vi.fn()
    const actions = {
      retryFailed,
      senderName: () => 'Test',
      targets: { editable: null, regenerable: null },
      reactions: {},
    } as unknown as MessageActions
    render(
      <AssistantContext.Provider value={stubEnvironment()}>
        <UiProvider container={null}>
          <Thread
            items={[
              bubble('u1', 'user', 'Hello'),
              {
                kind: 'run-error',
                key: 'run-error-r1',
                at: NOW,
                failure: { error: 'connection reset by peer', model: 'anthropic/claude-test' },
                retry,
              },
            ]}
            label="Conversation"
            actions={actions}
          />
        </UiProvider>
      </AssistantContext.Provider>,
    )
    return retryFailed
  }

  it('names the model that failed and its error, and retries the turn', () => {
    const retryFailed = renderFailure(true)
    const row = screen.getByRole('alert')
    expect(row.textContent).toContain('anthropic/claude-test failed to answer')
    expect(row.textContent).toContain('connection reset by peer')

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(retryFailed).toHaveBeenCalledOnce()
  })

  it('leaves out Retry on an older turn', () => {
    renderFailure(false)
    expect(screen.getByRole('alert')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })
})
