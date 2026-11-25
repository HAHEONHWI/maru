// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Message } from '../../shared/assistant'
import { AssistantContext, type AssistantEnvironment } from './context'
import type { AssistantState, AssistantStore } from './store'
import { Thread, type ThreadItem } from './Thread'
import { UiProvider } from './ui'

// A bubble with no speaker asks for the appearance of '' once per render, so these calls count
// bubble renders.
const bubbleRenders = vi.hoisted(() => ({ count: 0 }))

vi.mock('./agentAppearance', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./agentAppearance')>()
  return {
    ...actual,
    useResolvedAppearance: (id: string, name: string) => {
      if (id === '') bubbleRenders.count += 1
      return actual.useResolvedAppearance(id, name)
    },
  }
})

const NOW = Date.UTC(2026, 10, 17, 12, 0, 0)

function environment(): AssistantEnvironment {
  const state = {
    index: { agents: [], sessions: [], server: { kind: 'connected' }, routines: [] },
  } as unknown as AssistantState
  const store = {
    getState: () => state,
    subscribe: () => () => undefined,
  } as unknown as AssistantStore
  return { store } as AssistantEnvironment
}

function bubble(id: string, role: Message['role'], text: string): ThreadItem {
  return {
    kind: 'bubble',
    key: id,
    message: { id, role, text, timestamp: NOW, attachments: [], error: false, tool: null },
    delivery: { state: 'delivered' },
  }
}

function streaming(draft: string): ThreadItem {
  return {
    kind: 'streaming-run',
    key: 'stream',
    run: {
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
    },
  }
}

beforeEach(() => {
  bubbleRenders.count = 0
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.scrollTo = vi.fn()
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0)
    return 0
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('Thread while a reply streams', () => {
  it('does not re-render the delivered bubbles for each streamed token', () => {
    const env = environment()
    const history = [bubble('u1', 'user', 'Hello'), bubble('a1', 'assistant', 'Hi')]
    const tree = (draft: string) => (
      <AssistantContext.Provider value={env}>
        <UiProvider container={null}>
          <Thread
            items={[...history.map((item) => ({ ...item })), streaming(draft)]}
            label="Conversation"
          />
        </UiProvider>
      </AssistantContext.Provider>
    )
    const view = render(tree('One'))
    const afterMount = bubbleRenders.count
    expect(afterMount).toBeGreaterThan(0)

    for (const draft of ['One two', 'One two three', 'One two three four']) {
      act(() => {
        view.rerender(tree(draft))
      })
    }

    expect(bubbleRenders.count).toBe(afterMount)
  })
})
