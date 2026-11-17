// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { Agent } from '../../shared/assistant'
import { AssistantContext, type AssistantEnvironment } from './context'
import { SystemEvent } from './SystemEvent'
import type { SystemEvent as SystemEventModel } from './sysEvents'
import type { AssistantState, AssistantStore } from './store'

afterEach(() => cleanup())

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
})
