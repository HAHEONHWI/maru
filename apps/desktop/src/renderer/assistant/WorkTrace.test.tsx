// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RunStep } from '../../shared/assistant'
import type { Work } from './timeline'
import { WorkTrace } from './WorkTrace'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const START = new Date(2026, 10, 15, 10, 0, 0).getTime()

const step: RunStep = {
  id: 'call-1',
  tool: 'exec',
  title: 'Exec ls notes',
  status: 'done',
  startedAt: START,
  endedAt: START + 1000,
  input: 'ls notes',
  output: 'plan.md',
}

const work = (extra: Partial<Work> = {}): Work => ({
  state: 'running',
  startedAt: START,
  endedAt: null,
  steps: [step],
  subagents: [],
  ...extra,
})

describe('WorkTrace', () => {
  it('counts up once a second while the run works, then shows the total', () => {
    vi.useFakeTimers({ now: START + 21_000 })
    const { rerender } = render(<WorkTrace work={work()} />)
    expect(screen.getByText('Working for 21s')).toBeTruthy()

    act(() => vi.advanceTimersByTime(1000))
    expect(screen.getByText('Working for 22s')).toBeTruthy()

    rerender(<WorkTrace work={work({ state: 'done', endedAt: START + 21_000 })} />)
    act(() => vi.advanceTimersByTime(5000))
    expect(screen.getByText('Worked for 21s')).toBeTruthy()
  })

  it('shows steps while running and keeps each step’s input and output folded', () => {
    render(<WorkTrace work={work()} />)
    const row = screen.getByRole('button', { name: /Exec ls notes/ })
    expect(row.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('plan.md')).toBeNull()

    fireEvent.click(row)
    expect(screen.getByText('ls notes')).toBeTruthy()
    expect(screen.getByText('plan.md')).toBeTruthy()
  })

  it('folds a finished trace until it is opened', () => {
    render(<WorkTrace work={work({ state: 'done', endedAt: START + 9000 })} />)
    expect(screen.queryByRole('button', { name: /Exec ls notes/ })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Worked for 9s' }))
    fireEvent.click(screen.getByRole('button', { name: /Exec ls notes/ }))
    expect(screen.getByText('plan.md')).toBeTruthy()
  })
})
