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
    index: { connection: { kind: 'connecting' }, agents: [], sessions: [], routines: [] },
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
  createGroupSession: async (input) => ({ ok: true as const, sessionKey: input.sessionKey }),
  deleteGroupSession: async () => ({ ok: true as const }),
  setSessionLabel: async () => ({ ok: true as const }),
  agentToAgentPolicy: async () => ({
    ok: true as const,
    policy: { enabled: true, allow: null, canPatch: true },
  }),
  enableAgentToAgent: async () => ({ ok: true as const }),
  openRoutineSession: async () => ({ ok: false, error: 'offline' }),
  requestScopeUpgrade: async () => undefined,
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
    jobs: null,
    workers: null,
    modelAccounts: null,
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
    expect(screen.getByText('Read plan.md')).toBeTruthy()
    expect(screen.queryByText('Exec ls notes')).toBeNull()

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
    expect(screen.queryByText('Read plan.md')).toBeNull()
    expect(screen.queryByText('Exec ls notes')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Working' }))
    const row = screen.getByRole('button', { name: /Exec ls notes/ })
    expect(row.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('plan.md')).toBeNull()

    fireEvent.click(row)
    expect(screen.getByText('ls notes')).toBeTruthy()
    expect(screen.getByText('plan.md')).toBeTruthy()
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
    expect(screen.getByRole('button', { name: /Process poll p1/ })).toBeTruthy()
  })

  it('folds a finished trace until it is opened', () => {
    render(<WorkTrace work={work({ state: 'done', endedAt: START + 9000 })} />)
    expect(screen.queryByRole('button', { name: /Exec ls notes/ })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Worked for 9s' }))
    fireEvent.click(screen.getByRole('button', { name: /Exec ls notes/ }))
    expect(screen.getByText('plan.md')).toBeTruthy()
  })
})
