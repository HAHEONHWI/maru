// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Message, Run } from '../../shared/assistant'
import { AssistantContext, type AssistantEnvironment } from './context'
import type { AssistantState, AssistantStore } from './store'
import { Thread, type ThreadItem } from './Thread'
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
