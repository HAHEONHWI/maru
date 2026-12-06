// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ExchangeRow } from './ExchangeRow'
import type { RunStep } from '../../shared/assistant'
import type { ExchangeItem, ExchangeWork } from './exchangeFold'
import { formatTime } from './timeline'

afterEach(() => cleanup())

const item: ExchangeItem = {
  kind: 'exchange',
  key: 'exchange-ex-1',
  at: new Date(2026, 10, 17, 15, 2).getTime(),
  label: 'Research ↔ Writing',
  parties: [
    { id: 'research', name: 'Research' },
    { id: 'writing', name: 'Writing' },
  ],
  lines: [
    {
      id: 'e1',
      sender: 'Research',
      text: 'Can you check the draft length?',
      timestamp: new Date(2026, 10, 17, 15, 2).getTime(),
      work: [],
    },
    {
      id: 'a1',
      sender: 'Writing',
      text: 'The draft is four pages.',
      timestamp: new Date(2026, 10, 17, 15, 3).getTime(),
      work: [],
    },
  ],
  live: null,
}

const step: RunStep = {
  id: 'step-1',
  tool: 'read',
  title: 'Read draft.md',
  status: 'done',
  startedAt: new Date(2026, 10, 17, 15, 2, 10).getTime(),
  endedAt: new Date(2026, 10, 17, 15, 2, 12).getTime(),
  input: '{"path":"draft.md"}',
  output: 'four pages',
}

const work = (state: 'running' | 'done'): ExchangeWork => ({
  key: 'work-run-1',
  work: {
    state,
    startedAt: step.startedAt,
    endedAt: state === 'done' ? (step.endedAt ?? null) : null,
    steps: [step],
    subagents: [],
  },
})

const asked = item.lines[0]
if (!asked) throw new Error('no first line')

const running: ExchangeItem = {
  ...item,
  key: 'exchange-ex-live',
  lines: [asked],
  live: {
    sender: 'Writing',
    work: [work('running')],
    run: {
      runId: 'run-1',
      sessionKey: 'agent:writing:main',
      agentId: 'writing',
      state: 'running',
      startedAt: step.startedAt,
      endedAt: null,
      progress: null,
      draft: 'The draft is four',
      error: null,
      steps: [step],
    },
  },
}

const ended: ExchangeItem = {
  ...item,
  key: 'exchange-ex-live',
  lines: [asked, { ...(item.lines[1] ?? asked), work: [work('done')] }],
  live: null,
}

describe('ExchangeRow', () => {
  it('stays closed, then shows each message with its sender and time', () => {
    render(<ExchangeRow item={item} />)

    const toggle = screen.getByRole('button', { name: item.label })
    expect(toggle.textContent).not.toMatch(/Messages from|·/)
    expect(toggle.querySelectorAll('.avatar')).toHaveLength(2)
    expect(
      [...toggle.querySelectorAll('.exchange-row-name')].map((node) => node.textContent),
    ).toEqual(['Research', 'Writing'])
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('.exchange-row')?.getAttribute('data-state')).toBe('closed')
    expect(screen.queryByText('Can you check the draft length?')).toBeNull()

    fireEvent.click(toggle)

    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(document.querySelector('.exchange-row')?.getAttribute('data-state')).toBe('open')
    const lines = [...document.querySelectorAll('.exchange-row-line')].map(
      (line) => line.textContent,
    )
    expect(lines).toEqual([
      `Research${formatTime(item.lines[0]?.timestamp ?? 0)}Can you check the draft length?`,
      `Writing${formatTime(item.lines[1]?.timestamp ?? 0)}The draft is four pages.`,
    ])
  })

  it('opens a running exchange and keeps it open with its work once the reply lands', () => {
    const { rerender } = render(<ExchangeRow item={running} />)
    const row = () => document.querySelector('.exchange-row')
    expect(row()?.getAttribute('data-state')).toBe('open')
    expect(row()?.getAttribute('data-live')).toBe('true')
    expect(document.querySelectorAll('.exchange-row-work .work')).toHaveLength(1)
    expect(screen.getByText('The draft is four')).toBeTruthy()

    rerender(<ExchangeRow item={ended} />)

    expect(row()?.getAttribute('data-state')).toBe('open')
    expect(row()?.hasAttribute('data-live')).toBe(false)
    expect(screen.queryByText('The draft is four')).toBeNull()
    const order = [...document.querySelectorAll('.exchange-row-list > li')].map(
      (node) => node.className,
    )
    expect(order).toEqual(['exchange-row-line', 'exchange-row-work', 'exchange-row-line'])
    expect(screen.getByText('The draft is four pages.')).toBeTruthy()
  })

  it('remembers a watched exchange as open when its row mounts again', () => {
    render(<ExchangeRow item={running} />)
    cleanup()
    render(<ExchangeRow item={ended} />)
    expect(document.querySelector('.exchange-row')?.getAttribute('data-state')).toBe('open')
  })

  it('keeps an exchange it never saw running closed, with its work inside', () => {
    render(<ExchangeRow item={{ ...ended, key: 'exchange-ex-old' }} />)
    expect(document.querySelector('.exchange-row')?.getAttribute('data-state')).toBe('closed')
    expect(document.querySelector('.work')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: item.label }))
    expect(document.querySelectorAll('.exchange-row-work .work')).toHaveLength(1)
  })

  it('opens a closed exchange when a new turn in it starts running', () => {
    const { rerender } = render(<ExchangeRow item={{ ...ended, key: 'exchange-ex-again' }} />)
    expect(document.querySelector('.exchange-row')?.getAttribute('data-state')).toBe('closed')
    rerender(<ExchangeRow item={{ ...running, key: 'exchange-ex-again' }} />)
    expect(document.querySelector('.exchange-row')?.getAttribute('data-state')).toBe('open')
  })
})
