// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { Message, RunCard } from '../../shared/assistant'
import { TerminalWaitNotice } from './TerminalWaitNotice'
import { waitingOnTerminal } from './terminalWait'

afterEach(cleanup)

const row = (outcome: RunCard['outcome'], exec: string | null): Message => ({
  id: 'run-1',
  role: 'assistant',
  text: '',
  timestamp: 0,
  attachments: [],
  error: false,
  tool: null,
  run: {
    command: 'codex login',
    reason: 'Sign in',
    binding: 'a'.repeat(64),
    approval: 'appr-1',
    outcome,
    device: 'dev-1',
    exec,
  },
})

describe('terminal wait notice', () => {
  it('is waiting while a run card has a live exec and no outcome', () => {
    expect(waitingOnTerminal([row(null, 'exec-1')])).toBe(true)
  })

  it('is not waiting for an open card, a finished card, or no messages', () => {
    expect(waitingOnTerminal([row(null, null)])).toBe(false)
    expect(waitingOnTerminal([row({ by: 'ran', exitCode: 0 }, 'exec-1')])).toBe(false)
    expect(waitingOnTerminal(null)).toBe(false)
  })

  it('tells the person that replying in the chat cancels the wait', () => {
    render(<TerminalWaitNotice />)
    expect(screen.getByText('Waiting for your answer in the terminal')).toBeTruthy()
    expect(screen.getByText(/Reply here to cancel it/)).toBeTruthy()
  })
})
