// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AssistantApi, AssistantIndex, Message, Run, Subagent } from '../../shared/assistant'
import { AssistantApp } from './AssistantPanel'

afterEach(cleanup)

const MAIN = 'agent:chief:main'
const childKey = (letter: string) => `agent:chief:subagent:${letter}`
const now = Date.now()

const index: AssistantIndex = {
  connection: { kind: 'connected', serverVersion: 'test', scopes: [], methods: [] },
  agents: [
    {
      id: 'chief',
      name: 'Chief',
      emoji: null,
      title: null,
      isDefault: true,
      status: 'working',
      unread: 0,
      activity: null,
    },
  ],
  sessions: [
    {
      key: MAIN,
      agentId: 'chief',
      title: 'Price compare',
      preview: '',
      updatedAt: now,
      unread: false,
      unreadCount: 0,
      readThrough: null,
      running: true,
      briefing: false,
    },
  ],
  routines: [],
}

const message = (id: string, role: Message['role'], text: string, timestamp: number): Message => ({
  id,
  role,
  text,
  timestamp,
  attachments: [],
  error: false,
  tool: null,
})

const parentRun: Run = {
  runId: 'run-1',
  sessionKey: MAIN,
  agentId: 'chief',
  state: 'running',
  startedAt: now - 20_000,
  endedAt: null,
  progress: null,
  draft: '',
  error: null,
  steps: [],
}

const subagent = (letter: string, state: Subagent['state']): Subagent => ({
  sessionKey: childKey(letter),
  parentSessionKey: MAIN,
  label: `Price check ${letter.toUpperCase()}`,
  model: 'model-a',
  activity: 'Browsing the web',
  state,
  startedAt: now - 15_000,
  endedAt: state === 'running' ? null : now - 1000,
})

function stubApi() {
  return {
    snapshot: vi.fn(async () => ({
      index,
      runs: [parentRun],
      subagents: [subagent('a', 'running'), subagent('b', 'running'), subagent('c', 'done')],
    })),
    openSession: vi.fn(async (key: string | null) =>
      key === childKey('a')
        ? [message('task-a', 'user', 'Find the lowest price for part A.', now - 15_000)]
        : [message('u1', 'user', 'Compare the three parts.', now - 21_000)],
    ),
    readSession: vi.fn(async (key: string) =>
      key === childKey('a')
        ? [message('task-a', 'user', 'Find the lowest price for part A.', now - 15_000)]
        : [],
    ),
    send: vi.fn(async () => ({ ok: true as const, runId: 'run-2' })),
    abort: vi.fn(async () => undefined),
    controls: vi.fn(() => new Promise<never>(() => undefined)),
    patchSession: vi.fn(async () => ({ ok: false as const, error: 'unused' })),
    react: vi.fn(async () => ({ ok: true as const, reactions: [] })),
    listReactions: vi.fn(async () => ({})),
    setRoutineEnabled: vi.fn(async () => ({ ok: true as const })),
    updateRoutineSchedule: vi.fn(async () => ({ ok: true as const })),
    runRoutine: vi.fn(async () => ({ ok: true as const })),
    deleteAgent: vi.fn(async () => ({ ok: false as const, error: 'unavailable' })),
    createGroupSession: vi.fn(async (input) => ({
      ok: true as const,
      sessionKey: input.sessionKey,
    })),
    deleteGroupSession: vi.fn(async () => ({ ok: true as const })),
    setSessionLabel: vi.fn(async () => ({ ok: true as const })),
    agentToAgentPolicy: vi.fn(async () => ({
      ok: true as const,
      policy: { enabled: true, allow: null, canPatch: true },
    })),
    enableAgentToAgent: vi.fn(async () => ({ ok: true as const })),
    openRoutineSession: vi.fn(async () => ({ ok: false as const, error: 'No session yet' })),
    requestScopeUpgrade: vi.fn(async () => undefined),
    subscribe: vi.fn(() => () => undefined),
  } satisfies AssistantApi
}

async function renderPanel() {
  const api = stubApi()
  render(
    <AssistantApp
      api={api}
      platform="linux"
      versions={null}
      hasApprovals={false}
      connection={null}
    />,
  )
  const conversation = await screen.findByRole('log', { name: 'Conversation' })
  return { api, conversation }
}

describe('subagents', () => {
  it('opens a subagent from the trace in the rail and keeps the conversation open', async () => {
    const { api, conversation } = await renderPanel()
    fireEvent.click(within(conversation).getByRole('button', { name: /Price check A/ }))

    expect(screen.getByRole('heading', { name: 'Price check A' })).toBeTruthy()
    const child = await screen.findByRole('log', { name: 'Price check A conversation' })
    expect(within(child).getByText('Find the lowest price for part A.')).toBeTruthy()
    expect(screen.getByRole('log', { name: 'Conversation' })).toBeTruthy()
    expect(api.openSession.mock.calls.map(([key]) => key)).toEqual([MAIN])
    expect(api.readSession).toHaveBeenCalledWith(childKey('a'))
  })

  it('sends a follow-up to the subagent, not to the conversation', async () => {
    const { api, conversation } = await renderPanel()
    fireEvent.click(within(conversation).getByRole('button', { name: /Price check A/ }))

    const input = screen.getByRole('textbox', { name: 'Send follow-up with subagent.' })
    fireEvent.change(input, { target: { value: 'Include shipping.' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await vi.waitFor(() =>
      expect(api.send).toHaveBeenCalledExactlyOnceWith({
        sessionKey: childKey('a'),
        text: 'Include shipping.',
        files: [],
      }),
    )
  })

  it('counts running subagents above the composer and opens Activity from the chip', async () => {
    await renderPanel()
    fireEvent.click(screen.getByRole('button', { name: '2 subagents' }))

    expect(screen.getByRole('tab', { name: 'Workers', selected: true })).toBeTruthy()
    const list = screen.getByRole('list', { name: 'Recent subagents' })
    expect(
      within(list)
        .getAllByRole('button')
        .map((row) => row.textContent),
    ).toEqual([
      expect.stringContaining('Price check A'),
      expect.stringContaining('Price check B'),
      expect.stringContaining('Price check C'),
    ])
  })
})
