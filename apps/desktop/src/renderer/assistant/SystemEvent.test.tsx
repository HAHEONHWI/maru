// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { Agent, Message } from '../../shared/assistant'
import { withDirectGroupPreamble } from '../../shared/groupRouting'
import { AssistantContext, type AssistantEnvironment } from './context'
import { resetBotGroupsCache, saveBotGroups } from './groups'
import { SystemEvent } from './SystemEvent'
import { readSystemEvent, type SystemEvent as SystemEventModel } from './sysEvents'
import type { AssistantState, AssistantStore } from './store'

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  resetBotGroupsCache()
})

function renderEvent(event: SystemEventModel, agents: Agent[] = []) {
  const state = {
    index: {
      agents,
      sessions: [],
      connection: { kind: 'connected' },
      routines: [],
    },
  } as unknown as AssistantState
  const store = {
    getState: () => state,
    subscribe: () => () => undefined,
  } as unknown as AssistantStore
  const environment = { store } as AssistantEnvironment
  return render(
    <AssistantContext.Provider value={environment}>
      <SystemEvent event={event} />
    </AssistantContext.Provider>,
  )
}

describe('SystemEvent', () => {
  it('shows a compact label and expands to the raw text', () => {
    renderEvent({
      kind: 'background-task',
      label: 'Background task finished',
      rawText: 'An async command you ran earlier has completed. Output: ok',
    })
    expect(screen.getByText('Background task finished')).toBeTruthy()
    expect(screen.queryByText(/Output: ok/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Background task finished/ }))
    expect(screen.getByText(/Output: ok/)).toBeTruthy()
  })

  it('expands a handoff row to the passed message', () => {
    const event = readSystemEvent({
      id: 'tool-send-1',
      role: 'tool',
      text: '',
      timestamp: 1,
      attachments: [],
      error: false,
      tool: {
        tool: 'sessions_send',
        title: 'sessions_send',
        input: '{"agentId":"research","message":"Please check the queue."}',
        output: 'ok',
      },
    })
    if (!event) throw new Error('expected handoff system event')
    renderEvent(event)
    fireEvent.click(screen.getByRole('button', { name: /handed to research/ }))
    expect(screen.getByText(/To: research/)).toBeTruthy()
    expect(screen.getByText(/Please check the queue\./)).toBeTruthy()
  })

  it('renders no expandable detail when there is nothing to show', () => {
    const { container } = renderEvent({
      kind: 'handoff',
      label: '→ handed to research',
      rawText: '',
      sourceAgentId: 'research',
    })
    expect(screen.getByText('→ handed to research')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
    expect(container.querySelector('.system-event-raw')).toBeNull()
  })

  it('shows speaks-up action buttons', () => {
    renderEvent({
      kind: 'memory-speak-up',
      label: 'Memory loading is near the budget',
      rawText: 'Per-turn loading is at 85% of budget.',
      speakUpCase: 'budget',
      actions: [
        { id: 'open-memory', label: 'Open Memory' },
        { id: 'dismiss', label: 'Dismiss' },
      ],
    })
    fireEvent.click(screen.getByRole('button', { name: /Memory loading is near the budget/ }))
    expect(screen.getByRole('button', { name: 'Open Memory' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText('Memory loading is near the budget')).toBeNull()
  })

  it('shows the sending bot name for inter-session events, never You', () => {
    renderEvent(
      {
        kind: 'inter-session',
        label: 'Message from research',
        rawText: 'Queue depth is fine.',
        sourceAgentId: 'research',
        sourceSessionKey: 'agent:research:main',
      },
      [
        {
          id: 'research',
          name: 'Research',
          isDefault: false,
          emoji: null,
          title: null,
          status: 'idle',
          unread: 0,
          activity: null,
        },
      ],
    )
    expect(screen.getByText('Message from Research')).toBeTruthy()
    expect(screen.queryByText('You')).toBeNull()
  })

  it('renders a 1:1 direct team opener as a small "from team <name>" label instead of raw preamble', () => {
    saveBotGroups([
      {
        id: 'design-review',
        name: 'Design review',
        coordinatorId: 'chief',
        memberIds: ['chief', 'research'],
        sessionKey: 'agent:chief:group-design-review',
        createdAt: 1,
        updatedAt: 1,
      },
    ])
    const opener: Message = {
      id: 'direct-1',
      role: 'user',
      text: withDirectGroupPreamble(
        { id: 'design-review', name: 'Design review' },
        [
          { id: 'chief', name: 'Chief', displayName: 'Chief' },
          { id: 'research', name: 'Research', displayName: 'Research' },
        ],
        'p1',
        '@Research check contrast.',
      ),
      timestamp: 100,
      attachments: [],
      error: false,
      tool: null,
    }
    const event = readSystemEvent(opener)
    if (!event) throw new Error('expected group-message system event')
    renderEvent(event)
    expect(screen.getByText('from team Design review')).toBeTruthy()
    expect(screen.queryByText(/\[Maru group direct:/)).toBeNull()

    cleanup()
    const structured = readSystemEvent({
      ...opener,
      id: 'direct-2',
      text: '@Research check contrast.',
      fromGroup: 'design-review',
      groupName: 'Launch Ops',
    })
    if (!structured) throw new Error('expected structured group-message event')
    renderEvent(structured)
    expect(screen.getByText('from team Launch Ops')).toBeTruthy()
  })
})
