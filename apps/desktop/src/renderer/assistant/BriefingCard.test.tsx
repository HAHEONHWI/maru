// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { Message } from '../../shared/assistant'
import { BriefingCard } from './BriefingCard'
import type { BriefingRun } from './briefingFeed'
import { formatTime } from './timeline'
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
}

describe('BriefingCard', () => {
  it('shows time, routine name, and body, collapses, and has no Ask about this', async () => {
    render(
      <UiProvider container={document.body}>
        <BriefingCard run={run} />
      </UiProvider>,
    )

    expect(screen.getByText('Morning briefing')).toBeTruthy()
    expect(screen.getByText(formatTime(run.at))).toBeTruthy()
    expect(await screen.findByText('Two meetings today.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Ask about this' })).toBeNull()

    const toggle = screen.getByRole('button', { name: 'Collapse Morning briefing' })
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(toggle)
    expect(screen.queryByText('Two meetings today.')).toBeNull()
    expect(
      screen.getByRole('button', { name: 'Expand Morning briefing' }).getAttribute('aria-expanded'),
    ).toBe('false')
  })
})
