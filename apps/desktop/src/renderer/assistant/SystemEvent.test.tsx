// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { Agent, Message } from '../../shared/assistant'
import { withDirectGroupPreamble } from '../../shared/groupRouting'
import { AssistantContext, type AssistantEnvironment } from './context'
import { resetBotGroupsCache, seedBotGroups } from './groups'
import { SystemEvent } from './SystemEvent'
import { readSystemEvent, type SystemEvent as SystemEventModel } from './sysEvents'
import type { AssistantState, AssistantStore } from './store'

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  resetBotGroupsCache()
})

function environmentOf(agents: Agent[] = []): AssistantEnvironment {
  const state = {
    index: {
      agents,
      sessions: [],
      server: { kind: 'connected' },
      routines: [],
    },
  } as unknown as AssistantState
  const store = {
    getState: () => state,
    subscribe: () => () => undefined,
  } as unknown as AssistantStore
  return { store } as AssistantEnvironment
}

function renderEvent(event: SystemEventModel, agents: Agent[] = []) {
  return render(
    <AssistantContext.Provider value={environmentOf(agents)}>
      <SystemEvent event={event} />
    </AssistantContext.Provider>,
  )
}

describe('SystemEvent', () => {
  it('shows a waiting bot message with its place in line until its turn starts', () => {
    const bot: Message = {
      id: 'bm-1',
      role: 'user',
      text: 'Check the deploy.',
      timestamp: 1,
      attachments: [],
      error: false,
      tool: null,
      senderName: 'Lead',
      provenance: {
        kind: 'inter_session',
        sourceTool: 'bot.message',
        sourceSessionKey: 'agent:lead:main',
      },
    }
    const waiting = readSystemEvent({ ...bot, queuePosition: 2 })
    if (!waiting) throw new Error('expected a system event')
    const { rerender } = renderEvent(waiting)
    expect(screen.getByText('Waiting · #2 in line')).toBeTruthy()
    expect(
      screen.getByRole('button', { name: /^Message from \S+, Waiting · #2 in line/ }),
    ).toBeTruthy()
    const started = readSystemEvent(bot)
    if (!started) throw new Error('expected a system event')
    rerender(
      <AssistantContext.Provider value={environmentOf()}>
        <SystemEvent event={started} />
      </AssistantContext.Provider>,
    )
    expect(screen.getByRole('button', { name: /^Message from \S+\. Show details/ })).toBeTruthy()
    expect(screen.queryByText(/Waiting/)).toBeNull()
  })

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

  it('renders no expandable detail when there is nothing to show', () => {
    const { container } = renderEvent({
      kind: 'inter-session',
      label: 'Message from research',
      rawText: '',
      sourceAgentId: 'research',
    })
    expect(screen.getByText('Message from research')).toBeTruthy()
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

  it('shows the roster name for a UUID bot and never the id', () => {
    const uuid = 'f4b979ba-4c21-4b6e-8a10-111111111111'
    const { container } = renderEvent(
      {
        kind: 'inter-session',
        label: `Message from ${uuid}`,
        rawText: 'See the note.',
        sourceAgentId: uuid,
        sourceSessionKey: `agent:${uuid}:main`,
      },
      [
        {
          id: uuid,
          name: 'Field Notes',
          isDefault: false,
          emoji: null,
          title: null,
          status: 'idle',
          unread: 0,
          activity: null,
        },
      ],
    )
    expect(screen.getByText('Message from Field Notes')).toBeTruthy()
    expect(container.textContent).not.toContain(uuid)
  })

  it('says another bot when a UUID sender has no name', () => {
    const uuid = 'f4b979ba-4c21-4b6e-8a10-111111111111'
    const { container } = renderEvent({
      kind: 'inter-session',
      label: `Message from agent:${uuid}:main`,
      rawText: 'See the note.',
      sourceAgentId: uuid,
      sourceSessionKey: `agent:${uuid}:main`,
    })
    expect(screen.getByText('Message from another bot')).toBeTruthy()
    expect(container.textContent).not.toContain(uuid)
  })

  it('keeps an explicit sender such as Lead and you', () => {
    renderEvent(
      {
        kind: 'inter-session',
        label: 'Message from Lead and you',
        senderName: 'Lead and you',
        rawText: 'Check the dock.',
        sourceAgentId: 'lead',
        sourceSessionKey: 'agent:lead:main',
      },
      [
        {
          id: 'lead',
          name: 'Lead',
          isDefault: false,
          emoji: null,
          title: null,
          status: 'idle',
          unread: 0,
          activity: null,
        },
      ],
    )
    expect(screen.getByText('Message from Lead and you')).toBeTruthy()
  })

  it('renders a 1:1 direct team opener as a small "from team <name>" label instead of raw preamble', () => {
    seedBotGroups([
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
