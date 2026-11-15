import { describe, expect, it } from 'vitest'
import type { Message } from '../../shared/assistant'
import type { AgentFrame, ChatEvent, SessionRecord, StepUpdate } from './parse'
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

const agent = (signal: AgentFrame['signal'], at = 10, runId = 'r1'): AssistantEvent => ({
  type: 'agent',
  at,
  frame: { runId, sessionKey: DESK, agentId: 'chief', signal },
})

const step = (update: StepUpdate, at = 10, runId = 'r1') =>
  agent({ kind: 'step', step: update }, at, runId)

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
        steps: [],
      },
    ])
  })

  it('keeps the draft through the empty replace the Gateway sends before the final', () => {
    const streamed = fold(initialState, [
      chat(1, { state: 'delta', deltaText: 'Hi there', message: assistantText('Hi there') }),
      chat(2, { state: 'delta', deltaText: '', replace: true, message: assistantText('') }),
    ])
    expect(recentRuns(streamed)[0]).toMatchObject({ state: 'running', draft: 'Hi there' })

    const done = reduce(streamed, chat(3, { state: 'final' }, 20))
    expect(recentRuns(done)[0]).toMatchObject({ state: 'done', draft: 'Hi there' })
  })

  it('finishes a run seen only through agent events when its lifecycle ends', () => {
    const state = fold(loaded([session(DESK)]), [
      agent(null, 5),
      step({ id: 't1', tool: 'exec', title: 'Exec date', status: 'running' }, 6),
      agent({ kind: 'end', end: { outcome: 'done', error: null, reply: 'It is Monday.' } }, 9),
    ])
    expect(recentRuns(state)).toEqual([
      expect.objectContaining({
        runId: 'r1',
        agentId: 'chief',
        state: 'done',
        startedAt: 5,
        endedAt: 9,
        progress: null,
        draft: 'It is Monday.',
        steps: [expect.objectContaining({ id: 't1', status: 'done', endedAt: 9 })],
      }),
    ])

    const late = fold(state, [
      chat(7, { state: 'final', message: assistantText('It is Monday.') }, 12),
      step({ id: 't2', tool: 'exec', status: 'running' }, 13),
    ])
    expect(recentRuns(late)).toEqual(recentRuns(state))
  })

  it('marks open steps failed when the run errors or aborts', () => {
    const aborted = fold(initialState, [
      step({ id: 't1', tool: 'exec', title: 'Exec sleep 60', status: 'running' }, 5),
      agent({ kind: 'end', end: { outcome: 'aborted', error: null, reply: null } }, 8),
    ])
    expect(recentRuns(aborted)[0]).toMatchObject({
      state: 'aborted',
      steps: [{ id: 't1', status: 'error', endedAt: 8 }],
    })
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

describe('run steps', () => {
  it('builds steps from tool item start and end frames in call order', () => {
    const state = fold(initialState, [
      step({ id: 't1', tool: 'exec', title: 'Exec date', status: 'running' }, 10),
      step({ id: 't2', tool: 'read', title: 'Read notes.md', status: 'running' }, 11),
      step({ id: 't1', tool: 'exec', title: 'Exec date', status: 'done' }, 12),
      step({ id: 't2', tool: 'read', title: 'Read notes.md', status: 'error' }, 13),
    ])
    expect(recentRuns(state)[0]?.steps).toEqual([
      {
        id: 't1',
        tool: 'exec',
        title: 'Exec date',
        status: 'done',
        startedAt: 10,
        endedAt: 12,
        input: null,
        output: null,
      },
      {
        id: 't2',
        tool: 'read',
        title: 'Read notes.md',
        status: 'error',
        startedAt: 11,
        endedAt: 13,
        input: null,
        output: null,
      },
    ])
  })

  it('fills input and output from tool frames whichever arrives first', () => {
    const itemFirst = fold(initialState, [
      step({ id: 't1', tool: 'exec', title: 'Exec echo pong', status: 'running' }, 10),
      step({ id: 't1', tool: 'exec', input: 'echo pong' }, 10),
      step({ id: 't1', tool: 'exec', output: 'pong', status: 'done' }, 11),
      step({ id: 't1', tool: 'exec', title: 'Exec echo pong', status: 'done' }, 12),
    ])
    const toolFirst = fold(initialState, [
      step({ id: 't1', tool: 'exec', input: 'echo pong' }, 10),
      step({ id: 't1', tool: 'exec', title: 'Exec echo pong', status: 'running' }, 10),
      step({ id: 't1', tool: 'exec', title: 'Exec echo pong', status: 'done' }, 11),
      step({ id: 't1', tool: 'exec', output: 'pong', status: 'done' }, 12),
    ])
    const expected = {
      id: 't1',
      tool: 'exec',
      title: 'Exec echo pong',
      status: 'done',
      startedAt: 10,
      endedAt: 11,
      input: 'echo pong',
      output: 'pong',
    }
    expect(recentRuns(itemFirst)[0]?.steps).toEqual([expected])
    expect(recentRuns(toolFirst)[0]?.steps).toEqual([expected])
  })

  it('shows the latest running step as progress and falls back to the status phase', () => {
    const status = fold(initialState, [chat(1, { state: 'status', phase: 'starting_model' })])
    expect(recentRuns(status)[0]?.progress).toBe('starting model')

    const first = reduce(status, step({ id: 't1', title: 'Exec date', status: 'running' }))
    const second = reduce(first, step({ id: 't2', title: 'Read notes.md', status: 'running' }))
    expect(recentRuns(second)[0]?.progress).toBe('Read notes.md')

    const secondDone = reduce(second, step({ id: 't2', status: 'done' }))
    expect(recentRuns(secondDone)[0]?.progress).toBe('Exec date')

    const allDone = reduce(secondDone, step({ id: 't1', status: 'done' }))
    expect(recentRuns(allDone)[0]?.progress).toBe('starting model')

    const text = reduce(
      allDone,
      chat(2, { state: 'delta', deltaText: 'ok', message: assistantText('ok') }),
    )
    expect(recentRuns(text)[0]).toMatchObject({ progress: null, draft: 'ok' })
  })

  it('tracks steps for runs this app did not start', () => {
    const state = fold(loaded([session(BRIEFING)]), [
      {
        type: 'agent',
        at: 3,
        frame: {
          runId: 'cron-run',
          sessionKey: BRIEFING,
          agentId: 'brief',
          signal: { kind: 'step', step: { id: 't1', tool: 'web_search', status: 'running' } },
        },
      },
    ])
    expect(recentRuns(state)[0]).toMatchObject({
      runId: 'cron-run',
      sessionKey: BRIEFING,
      agentId: 'brief',
      state: 'running',
      progress: 'web_search',
      steps: [{ id: 't1', tool: 'web_search', title: 'web_search', status: 'running' }],
    })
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
    tool: null,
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
