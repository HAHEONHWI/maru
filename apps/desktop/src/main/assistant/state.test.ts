import { describe, expect, it } from 'vitest'
import type { Message } from '../../shared/assistant'
import type { ChatEvent, SessionRecord } from './parse'
import {
  briefingNotice,
  initialState,
  recentRuns,
  reduce,
  toIndex,
  type AssistantEvent,
  type AssistantState,
} from './state'

const DESK = 'agent:chief:desk'
const BRIEFING = 'agent:brief:cron:job-1'

const session = (key: string, overrides: Partial<SessionRecord> = {}): SessionRecord => ({
  key,
  agentId: key.split(':')[1] ?? '',
  title: null,
  preview: '',
  updatedAt: 0,
  unread: false,
  running: false,
  attention: null,
  failed: false,
  ...overrides,
})

const loaded = (sessions: SessionRecord[]): AssistantState =>
  reduce(initialState, {
    type: 'index-loaded',
    agents: [
      { id: 'chief', name: 'Chief', emoji: null, isDefault: true },
      { id: 'brief', name: 'Briefer', emoji: null, isDefault: false },
    ],
    sessions,
    routines: [],
    at: 0,
  })

const chat = (seq: number, frame: Partial<ChatEvent>, at = 10): AssistantEvent => ({
  type: 'chat',
  at,
  event: { runId: 'r1', sessionKey: DESK, seq, ...frame } as ChatEvent,
})

const assistantText = (text: string) => ({
  role: 'assistant',
  content: [{ type: 'text', text }],
  timestamp: 1,
})

const fold = (state: AssistantState, events: AssistantEvent[]) => events.reduce(reduce, state)

describe('run lifecycle', () => {
  it('streams deltas into the draft and finishes with the final text', () => {
    const state = fold(loaded([session(DESK)]), [
      { type: 'run-started', runId: 'r1', sessionKey: DESK, at: 5 },
      chat(1, { state: 'status', phase: 'starting_model' }),
      chat(2, { state: 'delta', deltaText: 'Hel', message: assistantText('Hel') }),
    ])
    expect(recentRuns(state)[0]).toMatchObject({ state: 'running', draft: 'Hel', progress: null })

    const done = fold(state, [
      chat(3, { state: 'delta', deltaText: 'lo' }),
      chat(4, { state: 'final', message: assistantText('Hello there') }, 20),
    ])
    expect(recentRuns(done)).toEqual([
      {
        runId: 'r1',
        sessionKey: DESK,
        agentId: 'chief',
        state: 'done',
        startedAt: 5,
        endedAt: 20,
        progress: null,
        draft: 'Hello there',
        error: null,
      },
    ])
  })

  it('shows the status phase and the latest tool title as progress until text streams', () => {
    const status = fold(initialState, [chat(1, { state: 'status', phase: 'starting_model' })])
    expect(recentRuns(status)[0]?.progress).toBe('starting model')

    const tool = reduce(status, {
      type: 'agent',
      at: 11,
      frame: { runId: 'r1', sessionKey: DESK, agentId: 'chief', progress: 'Exec date' },
    })
    expect(recentRuns(tool)[0]?.progress).toBe('Exec date')

    const text = reduce(
      tool,
      chat(2, { state: 'delta', deltaText: 'ok', message: assistantText('ok') }),
    )
    expect(recentRuns(text)[0]).toMatchObject({ progress: null, draft: 'ok' })
  })

  it('ignores replayed frames and anything after the run ends', () => {
    const done = fold(initialState, [
      chat(1, { state: 'delta', deltaText: 'Hi', message: assistantText('Hi') }),
      chat(1, { state: 'delta', deltaText: 'Hi', message: assistantText('Hi') }),
      chat(2, { state: 'final', message: assistantText('Hi') }),
      chat(3, { state: 'delta', deltaText: ' again', message: assistantText('Hi again') }),
      chat(4, { state: 'error', errorMessage: 'late' }),
    ])
    expect(recentRuns(done)).toEqual([
      expect.objectContaining({ state: 'done', draft: 'Hi', error: null }),
    ])
  })

  it('records errors and aborts as terminal states', () => {
    const failed = fold(initialState, [
      chat(1, { state: 'status', phase: 'starting_model' }),
      chat(2, { state: 'error', errorMessage: 'rate limited' }, 30),
    ])
    expect(recentRuns(failed)[0]).toMatchObject({
      state: 'error',
      error: 'rate limited',
      progress: null,
      endedAt: 30,
    })

    const aborted = fold(initialState, [chat(1, { state: 'aborted' }, 40)])
    expect(recentRuns(aborted)[0]).toMatchObject({ state: 'aborted', endedAt: 40 })
  })

  it('settles runs left running when a reloaded index says the session is idle', () => {
    const running = fold(loaded([session(DESK, { running: true })]), [
      chat(1, { state: 'status', phase: 'starting_model' }),
    ])
    const reloaded = reduce(running, {
      type: 'index-loaded',
      agents: [],
      sessions: [session(DESK, { running: false })],
      routines: [],
      at: 50,
    })
    expect(recentRuns(reloaded)[0]).toMatchObject({ state: 'done', endedAt: 50, progress: null })
  })
})

describe('index', () => {
  it('derives each agent unread count and status from its sessions', () => {
    const state = loaded([
      session(DESK, { unread: true, updatedAt: 3 }),
      session('agent:chief:notes', { unread: true, running: true, updatedAt: 2 }),
      session('agent:chief:old', { updatedAt: 1 }),
      session(BRIEFING, { attention: 'needs-user' }),
    ])
    expect(toIndex(state).agents).toEqual([
      { id: 'chief', name: 'Chief', emoji: null, isDefault: true, status: 'working', unread: 2 },
      {
        id: 'brief',
        name: 'Briefer',
        emoji: null,
        isDefault: false,
        status: 'needs-user',
        unread: 0,
      },
    ])

    const read = reduce(state, { type: 'session-read', sessionKey: DESK })
    expect(toIndex(read).agents[0]?.unread).toBe(1)
  })

  it('reports an error for an unread failed session and idles once it is read', () => {
    const state = loaded([session(DESK, { failed: true, unread: true })])
    expect(toIndex(state).agents[0]?.status).toBe('error')
    const read = reduce(state, { type: 'session-read', sessionKey: DESK })
    expect(toIndex(read).agents[0]?.status).toBe('idle')
  })

  it('lists sessions newest first, titles them, and flags briefings', () => {
    const state = loaded([
      session(DESK, { title: 'Desk', updatedAt: 1 }),
      session(BRIEFING, { updatedAt: 2 }),
    ])
    expect(
      toIndex(state).sessions.map(({ key, title, briefing }) => ({ key, title, briefing })),
    ).toEqual([
      { key: BRIEFING, title: 'cron:job-1', briefing: true },
      { key: DESK, title: 'Desk', briefing: false },
    ])
  })

  it('merges partial session updates and keeps fields the frame omitted', () => {
    const state = loaded([session(DESK, { title: 'Desk', preview: 'earlier' })])
    const next = reduce(state, {
      type: 'session-changed',
      change: {
        kind: 'updated',
        key: DESK,
        agentId: 'chief',
        fields: { unread: true, running: true },
      },
    })
    expect(toIndex(next).sessions[0]).toMatchObject({
      title: 'Desk',
      preview: 'earlier',
      unread: true,
      running: true,
    })
  })

  it('adds sessions it first hears about and drops deleted ones', () => {
    const added = reduce(loaded([]), {
      type: 'session-changed',
      change: { kind: 'updated', key: DESK, agentId: 'chief', fields: { unread: true } },
    })
    expect(toIndex(added).sessions.map((s) => s.key)).toEqual([DESK])
    const removed = reduce(added, {
      type: 'session-changed',
      change: { kind: 'removed', key: DESK },
    })
    expect(toIndex(removed).sessions).toEqual([])
  })
})

describe('briefingNotice', () => {
  const state = loaded([session(BRIEFING)])
  const message = (overrides: Partial<Message> = {}): Message => ({
    id: 'b1',
    role: 'assistant',
    text: 'Three things today\nfirst, ...',
    timestamp: 1,
    attachments: [],
    error: false,
    ...overrides,
  })

  it('announces a new briefing reply by agent name with its first line', () => {
    expect(briefingNotice(state, BRIEFING, message(), false)).toEqual({
      title: 'Briefer',
      body: 'Three things today',
      sessionKey: BRIEFING,
    })
  })

  it('stays quiet when focused, for user messages, and outside briefing sessions', () => {
    expect(briefingNotice(state, BRIEFING, message(), true)).toBeNull()
    expect(briefingNotice(state, BRIEFING, message({ role: 'user' }), false)).toBeNull()
    expect(briefingNotice(state, DESK, message(), false)).toBeNull()
  })

  it('shortens a long first line', () => {
    const notice = briefingNotice(state, BRIEFING, message({ text: 'x'.repeat(300) }), false)
    expect(notice?.body.length).toBe(120)
  })
})
