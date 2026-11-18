// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AssistantApi,
  AssistantIndex,
  Message,
  Routine,
  Session,
} from '../../shared/assistant'
import { AssistantApp } from './AssistantPanel'

const MAIN = 'agent:jarvis:main'
const BRIEFING = 'agent:jarvis:briefing'
const now = Date.now()

const session = (key: string, extra: Partial<Session> = {}): Session => ({
  key,
  agentId: 'jarvis',
  title: key,
  preview: '',
  updatedAt: now,
  unread: false,
  unreadCount: 0,
  readThrough: null,
  running: false,
  briefing: false,
  ...extra,
})

const index: AssistantIndex = {
  connection: { kind: 'connected', serverVersion: 'test', scopes: [], methods: [] },
  agents: [
    {
      id: 'jarvis',
      name: 'Chief of Staff',
      emoji: null,
      title: null,
      isDefault: true,
      status: 'idle',
      unread: 0,
      activity: null,
    },
  ],
  sessions: [session(MAIN), session(BRIEFING, { briefing: true, unread: true, unreadCount: 1 })],
  routines: [],
}

const message = (
  id: string,
  role: Message['role'],
  text: string,
  minutesAgo: number,
  extra: Partial<Message> = {},
): Message => ({
  id,
  role,
  text,
  timestamp: now - minutesAgo * 60_000,
  attachments: [],
  error: false,
  tool: null,
  ...extra,
})

const cron = (id: string, job: string, minutesAgo: number): Message =>
  message(id, 'user', `[cron:${job} ${job}] run`, minutesAgo, {
    provenance: { kind: 'internal_system', sourceTool: 'cron', jobId: job },
    display: false,
  })

const transcripts: Record<string, Message[]> = {
  [MAIN]: [message('m1', 'user', 'Plan my week', 30)],
  [BRIEFING]: [
    cron('b1', 'maru-brief-evening', 20),
    message('b2', 'assistant', 'Evening briefing: two new mails', 19),
    cron('b3', 'maru-brief-alerts', 10),
    message('b4', 'assistant', 'NO_REPLY', 9),
  ],
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(cleanup)

function stubApi(
  snapshot: AssistantIndex = index,
  history: Record<string, Message[]> = transcripts,
) {
  return {
    snapshot: vi.fn(async () => ({ index: snapshot, runs: [], subagents: [] })),
    openSession: vi.fn(async (key: string) => history[key] ?? []),
    readSession: vi.fn(async () => []),
    send: vi.fn(async () => ({ ok: true as const, runId: 'run-2' })),
    abort: vi.fn(async () => undefined),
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
    controls: vi.fn(() => new Promise<never>(() => undefined)),
    patchSession: vi.fn(async () => ({ ok: false as const, error: 'unused' })),
    subscribe: vi.fn(() => () => undefined),
  } satisfies AssistantApi
}

describe('Briefings tab', () => {
  it('keeps briefing output out of the bot conversation and shows it only in Briefings', async () => {
    render(
      <AssistantApp
        api={stubApi()}
        platform="linux"
        versions={null}
        hasApprovals={false}
        connection={null}
      />,
    )
    const chat = await screen.findByRole('log', { name: 'Conversation' })
    await within(chat).findByText('Plan my week')
    expect(within(chat).queryByText(/Evening briefing/)).toBeNull()
    expect(within(chat).queryByText('Nothing new')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Briefings, routines only, 1 unread' }))
    const feed = await screen.findByRole('log', { name: 'Routines only' })
    await within(feed).findByText(/Evening briefing/)
    expect(within(feed).queryByText('Plan my week')).toBeNull()
    expect(within(feed).queryByText('NO_REPLY')).toBeNull()
    expect(screen.queryByRole('textbox', { name: 'Message Chief of Staff' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Briefings, routines only' })).toBeTruthy()

    fireEvent.click(within(feed).getByRole('button', { name: 'Ask about this' }))
    const back = await screen.findByRole('log', { name: 'Conversation' })
    await within(back).findByText('Plan my week')
    expect(screen.getByRole('status', { name: 'Replying to Chief of Staff' })).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Message Chief of Staff' })).toBeTruthy()
  })

  it('never shows main-session replies in Briefings, even when a routine points at main', async () => {
    const routineFromMain: Routine = {
      id: 'install-check',
      name: 'Install check',
      agentId: 'jarvis',
      enabled: true,
      schedule: 'Daily at 3:00 PM',
      cronExpr: '0 15 * * *',
      tz: null,
      nextRunAt: null,
      lastStatus: 'ok',
      sessionKey: MAIN,
    }
    // A message-tool send leaves an assistant row with no user turn before it.
    const mainHistory: Message[] = [
      message('r1', 'assistant', 'Install report: the plugin is installed', 15),
      message('m1', 'user', 'Plan my week', 10),
    ]
    render(
      <AssistantApp
        api={stubApi(
          { ...index, routines: [routineFromMain] },
          { ...transcripts, [MAIN]: mainHistory },
        )}
        platform="linux"
        versions={null}
        hasApprovals={false}
        connection={null}
      />,
    )
    const chat = await screen.findByRole('log', { name: 'Conversation' })
    await within(chat).findByText('Install report: the plugin is installed')

    fireEvent.click(screen.getByRole('button', { name: 'Briefings, routines only, 1 unread' }))
    const feed = await screen.findByRole('log', { name: 'Routines only' })
    await within(feed).findByText(/Evening briefing/)
    expect(within(feed).queryByText(/Install report/)).toBeNull()
  })
})
