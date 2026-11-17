// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Message } from '../../shared/assistant'
import { BriefingCard, BriefingQuietLine } from './BriefingCard'
import type { BriefingRun } from './briefingFeed'
import { ThreadContext, type MessageActions } from './thread-context'
import { UiProvider } from './ui'

afterEach(() => cleanup())

const output: Message = {
  id: 'a1',
  role: 'assistant',
  text: 'Two meetings today.',
  timestamp: new Date(2026, 10, 17, 8, 16).getTime(),
  attachments: [],
  error: false,
  tool: null,
}

const run: BriefingRun = {
  id: 'a1',
  at: output.timestamp,
  routineName: 'Morning briefing',
  output,
  quiet: false,
  preview: 'Good morning. Two meetings today.',
}

describe('BriefingCard', () => {
  it('shows time, routine name, body, and offers Ask about this', () => {
    const reply = vi.fn()
    const actions = {
      senderName: () => 'Bot',
      reply,
      edit: () => undefined,
      regenerate: () => undefined,
      react: () => undefined,
      targets: { editable: null, regenerable: null },
      reactions: {},
    } satisfies MessageActions

    render(
      <UiProvider container={document.body}>
        <ThreadContext.Provider
          value={{
            actions,
            has: () => true,
            jumpTo: () => undefined,
            announce: () => undefined,
          }}
        >
          <BriefingCard run={run} />
        </ThreadContext.Provider>
      </UiProvider>,
    )

    expect(screen.getByText('Morning briefing')).toBeTruthy()
    expect(screen.getByText('Two meetings today.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Ask about this' }))
    expect(reply).toHaveBeenCalledWith(output)
  })
})

describe('BriefingQuietLine', () => {
  it('renders the nothing-new line', () => {
    render(
      <BriefingQuietLine
        run={{
          id: 'q1',
          at: output.timestamp,
          routineName: 'Alerts',
          output: null,
          quiet: true,
          preview: 'Nothing new',
        }}
      />,
    )
    expect(screen.getByText('Nothing new')).toBeTruthy()
    expect(screen.getByText('Alerts')).toBeTruthy()
  })
})
