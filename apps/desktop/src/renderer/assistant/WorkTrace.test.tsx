// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AssistantApi, RunStep } from '../../shared/assistant'
import { AssistantContext } from './context'
import { createAssistantStore } from './store'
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

const idleApi: AssistantApi = {
  snapshot: async () => ({
    index: { agents: [], sessions: [], routines: [] },
    runs: [],
    subagents: [],
  }),
  openSession: async () => [],
  readSession: async () => [],
  send: async () => ({ ok: false, error: 'offline' }),
  abort: async () => undefined,
  controls: () => new Promise<never>(() => undefined),
  patchSession: async () => ({ ok: false as const, error: 'unused' }),
  react: async () => ({ ok: true as const, reactions: [] }),
  listReactions: async () => ({}),
  setRoutineEnabled: async () => ({ ok: false, error: 'offline' }),
  updateRoutineSchedule: async () => ({ ok: false, error: 'offline' }),
  runRoutine: async () => ({ ok: false, error: 'offline' }),
  deleteAgent: async () => ({ ok: false as const, error: 'unavailable' }),
  openRoutineSession: async () => ({ ok: false, error: 'offline' }),
  subscribe: () => () => undefined,
}

function InPanel({ children }: { children: React.ReactNode }) {
  const environment = {
    store: createAssistantStore(idleApi),
    platform: 'linux',
    versions: null,
    hasApprovals: false,
    connection: null,
    memory: null,
    workers: null,
    workspaceLayout: null,
  }
  return <AssistantContext.Provider value={environment}>{children}</AssistantContext.Provider>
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
  it('shows the status of a routine run on the live line instead of its step', () => {
    vi.useFakeTimers({ now: START + 9000 })
    render(
      <WorkTrace
        work={work({ status: 'Writing the briefing', steps: [{ ...step, status: 'running' }] })}
      />,
      { wrapper: InPanel },
    )
    fireEvent.click(screen.getByRole('button', { name: 'Working' }))
    expect(screen.getByTestId('work-live-step').textContent).toContain('Writing the briefing')
    expect(screen.queryByText('Exec ls notes')).toBeNull()
  })

  it('stays open after the run yields while a subagent it started still runs', () => {
    vi.useFakeTimers({ now: START + 9000 })
    const child = {
      sessionKey: 'agent:test:subagent:1',
      parentSessionKey: 'agent:test:main',
      label: 'Price check A',
      model: 'model-a',
      activity: 'Browse the web',
      state: 'running' as const,
      startedAt: START + 1000,
      endedAt: null,
    }
    const { rerender } = render(
      <WorkTrace work={work({ state: 'done', endedAt: START + 5000, subagents: [child] })} />,
      { wrapper: InPanel },
    )
    expect(screen.getByText('Price check A')).toBeTruthy()

    rerender(
      <WorkTrace
        work={work({
          state: 'done',
          endedAt: START + 5000,
          subagents: [{ ...child, state: 'done', endedAt: START + 8000 }],
        })}
      />,
    )
    expect(screen.queryByText('Price check A')).toBeNull()
  })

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

  it('opens on the first details and closes when the work ends', () => {
    const { rerender } = render(<WorkTrace work={work({ steps: [] })} />)
    expect(screen.getByTestId('work-live-thinking')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Working' }).getAttribute('aria-expanded')).toBe(
      'false',
    )

    const progressNotes = [{ id: 'first', text: 'First step started.', at: START }]
    rerender(<WorkTrace work={work({ steps: [], progressNotes })} />)
    expect(screen.getByRole('button', { name: 'Working' }).getAttribute('aria-expanded')).toBe(
      'true',
    )
    expect(screen.getByText('First step started.')).toBeTruthy()

    rerender(<WorkTrace work={work({ state: 'done', endedAt: START + 3_000, progressNotes })} />)
    const toggle = screen.getByRole('button', { name: 'Worked for 3s' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('First step started.')).toBeNull()
    fireEvent.click(toggle)
    expect(screen.getByText('First step started.')).toBeTruthy()

    rerender(<WorkTrace work={work({ progressNotes })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Working' }))
    rerender(<WorkTrace work={work({ progressNotes: [...progressNotes] })} />)
    expect(screen.getByRole('button', { name: 'Working' }).getAttribute('aria-expanded')).toBe(
      'false',
    )
  })

  it('shows only the single current step in place while running and reveals finished steps when expanded', () => {
    const secondStep: RunStep = {
      id: 'call-2',
      tool: 'read',
      title: 'Read plan.md',
      status: 'running',
      startedAt: START + 1000,
      endedAt: null,
      input: '{"path":"plan.md"}',
      output: null,
    }
    const { rerender } = render(<WorkTrace work={work({ steps: [step, secondStep] })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Working' }))
    expect(screen.getByText('Reading plan.md')).toBeTruthy()
    expect(screen.queryByText('Exec ls notes')).toBeNull()
    expect(
      document.querySelector('.work-live-step .status-mark')?.getAttribute('data-status'),
    ).toBe('running')
    expect(document.querySelector('.step-list .status-mark')).toBeNull()

    const thirdStep: RunStep = {
      id: 'call-3',
      tool: 'web_search',
      title: 'Web search benchmarks',
      status: 'running',
      startedAt: START + 2000,
      endedAt: null,
      input: null,
      output: null,
    }
    rerender(
      <WorkTrace
        work={work({
          steps: [step, { ...secondStep, status: 'done', endedAt: START + 2000 }, thirdStep],
        })}
      />,
    )
    expect(screen.getByText('Web search benchmarks')).toBeTruthy()
    expect(screen.queryByText('Reading plan.md')).toBeNull()
    expect(screen.queryByText('Exec ls notes')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Working' }))
    const row = screen.getByRole('button', { name: /Exec ls notes/ })
    expect(row.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('plan.md')).toBeNull()

    fireEvent.click(row)
    expect(screen.getByText('Arguments')).toBeTruthy()
    expect(screen.getByText('Result')).toBeTruthy()
    expect(screen.getByText('ls notes')).toBeTruthy()
    expect(screen.getByText('plan.md')).toBeTruthy()
    expect(document.querySelector('.status-mark')).toBeNull()
    expect(document.querySelector('.work-live-step')).toBeNull()
  })

  it("lists the bot's background exec and its process polls as its own steps", () => {
    const background: RunStep = {
      ...step,
      id: 'call-bg',
      title: 'Exec sleep 25; tail -n 5 install.log',
      input: 'sleep 25; tail -n 5 install.log',
      output: 'Command still running (session p1). Use process to poll.',
    }
    const poll: RunStep = {
      ...step,
      id: 'call-poll',
      tool: 'process',
      title: 'Process poll p1',
      input: '{"action":"poll","sessionId":"p1"}',
      output: 'install done',
      startedAt: START + 30_000,
      endedAt: START + 31_000,
    }
    render(
      <WorkTrace
        work={work({ state: 'done', endedAt: START + 73_000, steps: [background, poll] })}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Worked for 1m 13s' }))
    expect(screen.getByRole('button', { name: /Exec sleep 25/ })).toBeTruthy()
    expect(
      screen.getByRole('button', { name: 'Check command status' }).getAttribute('aria-description'),
    ).toBe('Completed')
  })

  it('folds a finished trace until it is opened', () => {
    render(<WorkTrace work={work({ state: 'done', endedAt: START + 9000 })} />)
    expect(screen.queryByRole('button', { name: /Exec ls notes/ })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Worked for 9s' }))
    fireEvent.click(screen.getByRole('button', { name: /Exec ls notes/ }))
    expect(screen.getByText('plan.md')).toBeTruthy()
    expect(document.querySelector('.status-mark')).toBeNull()
  })

  it('keeps a failed command title plain and exposes the status and result', () => {
    const failed: RunStep = {
      ...step,
      tool: 'shell',
      status: 'error',
      input: '{"command":"printf example"}',
      output: 'Exit code 1',
    }
    render(<WorkTrace work={work({ steps: [failed] })} />)
    const row = screen.getByRole('button', { name: 'printf example' })
    expect(row.getAttribute('aria-description')).toBe('Failed')
    expect(screen.queryByText('Exit code 1')).toBeNull()

    fireEvent.click(row)
    expect(screen.getByText('Exit code 1')).toBeTruthy()
    fireEvent.click(row)
    expect(row.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('Exit code 1')).toBeNull()
  })

  it('shows one live search line and hides raw output', () => {
    const searching: RunStep = {
      id: 'call-search',
      tool: 'search',
      title: '1 PNG image data, 640 x 480',
      status: 'running',
      startedAt: START + 2_000,
      endedAt: null,
      input: '{"query":"venue notes"}',
      output: null,
    }
    render(<WorkTrace work={work({ steps: [{ ...step, status: 'done' }, searching] })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Working' }))
    const live = screen.getByTestId('work-live-step')
    expect(live.textContent).toContain('Searching "venue notes"')
    expect(screen.queryByText(/PNG image data/)).toBeNull()
    expect(screen.queryByText('Exec ls notes')).toBeNull()
    expect(screen.queryByTestId('work-live-thinking')).toBeNull()
    expect(live.querySelector('.status-mark')?.getAttribute('data-status')).toBe('running')
  })

  it('shows Thinking while a run is live and no tool is running', () => {
    render(<WorkTrace work={work({ steps: [step] })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Working' }))
    const line = screen.getByTestId('work-live-thinking')
    expect(line.textContent).toBe('Thinking…')
    expect(line.querySelector('.status-mark')?.getAttribute('data-status')).toBe('running')
    expect(screen.queryByText('Exec ls notes')).toBeNull()
    expect(screen.queryByTestId('work-live-step')).toBeNull()
  })

  it('keeps the same live line and spinner when Thinking gives way to a tool step', () => {
    const { rerender } = render(<WorkTrace work={work({ steps: [step] })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Working' }))
    const line = screen.getByTestId('work-live-thinking')
    const title = line.querySelector('.step-title')
    const mark = line.querySelector('.status-mark')
    expect(title?.textContent).toBe('Thinking…')

    const searching: RunStep = {
      id: 'call-search',
      tool: 'search',
      title: '1 PNG image data, 640 x 480',
      status: 'running',
      startedAt: START + 2_000,
      endedAt: null,
      input: '{"query":"venue notes"}',
      output: null,
    }
    rerender(<WorkTrace work={work({ steps: [{ ...step, status: 'done' }, searching] })} />)
    const next = screen.getByTestId('work-live-step')
    expect(next).toBe(line)
    expect(next.querySelector('.step-title')).toBe(title)
    expect(next.querySelector('.step-title')?.textContent).toBe('Searching "venue notes"')
    expect(next.querySelector('.status-mark')).toBe(mark)

    const reading: RunStep = {
      id: 'call-read',
      tool: 'read',
      title: 'Read plan.md',
      status: 'running',
      startedAt: START + 3_000,
      endedAt: null,
      input: '{"path":"plan.md"}',
      output: null,
    }
    rerender(
      <WorkTrace
        work={work({
          steps: [
            { ...step, status: 'done' },
            { ...searching, status: 'done', endedAt: START + 3_000 },
            reading,
          ],
        })}
      />,
    )
    const later = screen.getByTestId('work-live-step')
    expect(later).toBe(line)
    expect(later.querySelector('.step-title')).toBe(title)
    expect(later.querySelector('.step-title')?.textContent).toBe('Reading plan.md')
    expect(later.querySelector('.status-mark')).toBe(mark)
    expect(screen.queryByTestId('work-live-thinking')).toBeNull()
  })
})
