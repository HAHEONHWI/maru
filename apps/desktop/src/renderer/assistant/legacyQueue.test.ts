// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushLegacyQueue, takeLegacyQueue } from './legacyQueue'
import type { AssistantStore } from './store'

afterEach(() => window.localStorage.clear())

describe('legacy message queue', () => {
  it('sends what the old local queue held to the server once, in order', async () => {
    window.localStorage.setItem(
      'maru.messageQueue',
      JSON.stringify({
        'agent:research:main': [
          { id: 'q1', text: 'first' },
          { id: 'q2', text: '  ' },
          { id: 'q3', text: 'second' },
        ],
        'agent:chief:main': [{ id: 'q4', text: 'other chat' }],
      }),
    )
    const send = vi.fn<AssistantStore['send']>(() => Promise.resolve())
    const store = { send } as unknown as AssistantStore

    await flushLegacyQueue(store)
    await flushLegacyQueue(store)

    expect(send.mock.calls.map(([text, files, sessionKey]) => [text, files, sessionKey])).toEqual([
      ['first', [], 'agent:research:main'],
      ['second', [], 'agent:research:main'],
      ['other chat', [], 'agent:chief:main'],
    ])
    expect(window.localStorage.getItem('maru.messageQueue')).toBeNull()
  })

  it('drops a stored queue it cannot read', () => {
    window.localStorage.setItem('maru.messageQueue', '{not json')
    expect(takeLegacyQueue()).toEqual([])
    expect(window.localStorage.getItem('maru.messageQueue')).toBeNull()
  })
})
