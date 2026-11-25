// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Message } from '../../shared/assistant'
import { HandoffReplyCard } from './HandoffReplyCard'
import { AssistantContext, type AssistantEnvironment } from './context'
import type { AssistantStore } from './store'

afterEach(() => {
  cleanup()
})

describe('HandoffReplyCard', () => {
  it('shows the reply and opens the mentioned bot', () => {
    const dispatch = vi.fn()
    const store = {
      dispatch,
      getState: () => ({ index: { agents: [] } }),
      subscribe: () => () => undefined,
    } as unknown as AssistantStore
    const message: Message = {
      id: 'card-1',
      role: 'assistant',
      text: 'shipped the draft',
      timestamp: 1,
      attachments: [],
      error: false,
      tool: null,
      handoffReply: { bot: 'scout', name: 'Scout', conversation: 'conv-scout' },
    }
    render(
      <AssistantContext.Provider value={{ store } as AssistantEnvironment}>
        <HandoffReplyCard message={message} />
      </AssistantContext.Provider>,
    )
    expect(screen.getByRole('article', { name: 'Reply from Scout' })).toBeTruthy()
    expect(screen.getByText('shipped the draft')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Open chat' }))
    expect(dispatch).toHaveBeenCalledWith({ type: 'select-agent', agentId: 'scout' })
  })
})
