import { describe, expect, it } from 'vitest'
import {
  parseSessions,
  sessionRecord,
  type AgentFrame,
  type ChatEvent,
  type SessionFields,
  type SessionRecord,
  type StepUpdate,
} from './parse'
import {
  changedSubagents,
  initialState,
  recentRuns,
  reduce,
  subagents,
  toIndex,
  unreadTotal,
  type AssistantEvent,
  type AssistantState,
} from './state'

const DESK = 'agent:chief:desk'
const BRIEFING = 'agent:brief:cron:job-1'
const CHILD = 'agent:chief:subagent:1'

const session = (key: string, overrides: Partial<SessionRecord> = {}): SessionRecord =>
  sessionRecord(key, key.split(':')[1] ?? '', overrides)

const loaded = (sessions: SessionRecord[]): AssistantState =>
  reduce(initialState, {
    type: 'index-loaded',
    agents: [
      { id: 'chief', name: 'Chief', emoji: null, title: null, isDefault: true },
      { id: 'brief', name: 'Briefer', emoji: null, title: null, isDefault: false },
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
  frame: { runId, sessionKey: DESK, agentId: 'chief', parentKey: null, signal },
})

const step = (update: StepUpdate, at = 10, runId = 'r1') =>
  agent({ kind: 'step', step: update }, at, runId)

const childFrame = (signal: AgentFrame['signal'], at: number): AssistantEvent => ({
  type: 'agent',
  at,
  frame: { runId: 'child-run', sessionKey: CHILD, agentId: 'chief', parentKey: DESK, signal },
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
        steps: [],
      },
    ])
  })

  it('ends a run as failed when its final carries a model error and no text', () => {
    const state = fold(loaded([session(DESK)]), [
      { type: 'run-started', runId: 'r1', sessionKey: DESK, at: 5 },
      chat(1, { state: 'status', phase: 'starting_model' }),
      chat(
        2,
        {
          state: 'final',
          stopReason: 'error',
          message: {
            role: 'assistant',
            content: [],
            stopReason: 'error',
            errorMessage: 'connection reset by peer',
            provider: 'anthropic',
            model: 'claude-test',
          },
        },
        20,
      ),
    ])
    expect(recentRuns(state)[0]).toMatchObject({
      state: 'error',
      error: 'connection reset by peer',
      failedModel: 'anthropic/claude-test',
      endedAt: 20,
    })
  })

  it('names the last model the fallback chain tried when the run fails', () => {
    const state = fold(loaded([session(DESK)]), [
      { type: 'run-started', runId: 'r1', sessionKey: DESK, at: 5 },
      agent({ kind: 'model', model: 'openai/gpt-test' }),
      chat(1, { state: 'error', errorMessage: 'All models failed' }, 20),
    ])
    expect(recentRuns(state)[0]).toMatchObject({
      state: 'error',
      error: 'All models failed',
      failedModel: 'openai/gpt-test',
    })
  })

  it('keeps a final with text as a reply even when its stop reason is error', () => {
    const state = fold(loaded([session(DESK)]), [
      { type: 'run-started', runId: 'r1', sessionKey: DESK, at: 5 },
      chat(1, { state: 'final', stopReason: 'error', message: assistantText('partial answer') }),
    ])
    expect(recentRuns(state)[0]).toMatchObject({ state: 'done', draft: 'partial answer' })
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

  it('clears a NO_REPLY draft so the silent token never shows as streaming text', () => {
    const streamed = fold(initialState, [
      chat(1, { state: 'delta', deltaText: 'Working…', message: assistantText('Working…') }),
      chat(2, {
        state: 'delta',
        deltaText: 'NO_REPLY',
        replace: true,
        message: assistantText('NO_REPLY'),
      }),
    ])
    expect(recentRuns(streamed)[0]).toMatchObject({ state: 'running', draft: '' })

    const done = fold(streamed, [
      chat(3, { state: 'final', message: assistantText('NO_REPLY') }, 20),
    ])
    expect(recentRuns(done)[0]).toMatchObject({ state: 'done', draft: '', error: null })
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
          parentKey: null,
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
      {
        id: 'chief',
        name: 'Chief',
        emoji: null,
        title: null,
        isDefault: true,
        status: 'thinking',
        unread: 2,
        activity: null,
      },
      {
        id: 'brief',
        name: 'Briefer',
        emoji: null,
        title: null,
        isDefault: false,
        status: 'waiting',
        unread: 0,
        activity: null,
      },
    ])

    const read = reduce(state, { type: 'session-read', sessionKey: DESK, through: null })
    expect(toIndex(read).agents[0]?.unread).toBe(1)
  })

  it('reports blocked for an unread failed session and idles once it is read', () => {
    const state = loaded([session(DESK, { outcome: 'error', unread: true })])
    expect(toIndex(state).agents[0]?.status).toBe('blocked')
    const read = reduce(state, { type: 'session-read', sessionKey: DESK, through: null })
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

describe('unread replies and read mark', () => {
  const changed = (fields: SessionFields): AssistantEvent => ({
    type: 'session-changed',
    change: { kind: 'updated', key: DESK, agentId: 'chief', fields },
  })
  const replied: AssistantEvent = { type: 'unread-reply', sessionKey: DESK }
  const desk = (state: AssistantState) => toIndex(state).sessions.find((row) => row.key === DESK)

  it('counts each unread reply and sums the counts per bot, routines by visible replies only', () => {
    const routine = 'agent:chief:cron:job-2'
    const state = fold(
      loaded([
        session(DESK, { unread: true }),
        session('agent:chief:notes', { unread: true }),
        session(routine, { unread: true }),
      ]),
      [replied, replied, replied],
    )
    expect(desk(state)).toMatchObject({ unread: true, unreadCount: 3 })
    // A quiet run leaves the Gateway flag set but no reply Maru counted.
    expect(toIndex(state).agents.find((row) => row.id === 'chief')?.unread).toBe(4)
    expect(unreadTotal(toIndex(state))).toBe(4)

    const card = reduce(state, { type: 'unread-reply', sessionKey: routine })
    expect(toIndex(card).agents.find((row) => row.id === 'chief')?.unread).toBe(5)
    expect(unreadTotal(toIndex(card))).toBe(5)
  })

  it('shows no count until the Gateway flags the session unread', () => {
    const state = fold(loaded([session(DESK)]), [replied])
    expect(desk(state)).toMatchObject({ unread: false, unreadCount: 0 })
    expect(desk(reduce(state, changed({ unread: true })))?.unreadCount).toBe(1)
  })

  it('reading clears the count and moves the read mark forward', () => {
    const state = fold(loaded([session(DESK, { unread: true })]), [replied, replied])
    const read = reduce(state, { type: 'session-read', sessionKey: DESK, through: 70 })
    expect(desk(read)).toMatchObject({ unread: false, unreadCount: 0, readThrough: 70 })
    const again = reduce(read, { type: 'session-read', sessionKey: DESK, through: null })
    expect(again).toBe(read)
  })

  it('keeps the count and the read mark through Gateway changes and index reloads', () => {
    const state = fold(loaded([session(DESK)]), [
      { type: 'session-read', sessionKey: DESK, through: 50 },
      changed({ unread: true }),
      replied,
      replied,
      changed({ preview: 'newer' }),
    ])
    expect(desk(state)).toMatchObject({ unreadCount: 2, readThrough: 50, preview: 'newer' })

    const reloaded = reduce(state, {
      type: 'index-loaded',
      agents: [{ id: 'chief', name: 'Chief', emoji: null, title: null, isDefault: true }],
      sessions: [session(DESK, { unread: true })],
      routines: [],
      at: 0,
    })
    expect(desk(reloaded)).toMatchObject({ unreadCount: 2, readThrough: 50 })
  })

  it('drops the count when the session is read on another device', () => {
    const state = fold(loaded([session(DESK, { unread: true })]), [replied, replied, replied])
    const readElsewhere = fold(state, [changed({ unread: false }), changed({ unread: true })])
    expect(desk(readElsewhere)?.unreadCount).toBe(1)
  })
})

describe('subagents', () => {
  const announced = (fields: Partial<SessionRecord>): AssistantEvent => ({
    type: 'session-changed',
    change: {
      kind: 'updated',
      key: CHILD,
      agentId: 'chief',
      fields: { parentKey: DESK, ...fields },
    },
  })

  it('follows a spawned child from its row through its run steps to the row saying done', () => {
    const spawned = fold(loaded([session(DESK)]), [
      announced({ title: 'pong-check', model: 'model-a', running: true, startedAt: 4 }),
    ])
    expect(subagents(spawned)).toEqual([
      {
        sessionKey: CHILD,
        parentSessionKey: DESK,
        label: 'pong-check',
        model: 'model-a',
        activity: null,
        state: 'running',
        startedAt: 4,
        endedAt: null,
      },
    ])

    const working = fold(spawned, [
      childFrame(null, 5),
      childFrame({ kind: 'model', model: 'model-b' }, 5),
      childFrame(
        { kind: 'step', step: { id: 't1', title: 'Exec echo pong', status: 'running' } },
        6,
      ),
    ])
    expect(subagents(working)[0]).toMatchObject({
      activity: 'Exec echo pong',
      model: 'model-b',
      state: 'running',
      startedAt: 4,
    })

    const runEnded = fold(working, [
      childFrame({ kind: 'step', step: { id: 't1', status: 'done' } }, 7),
      childFrame({ kind: 'end', end: { outcome: 'done', error: null, reply: 'pong' } }, 9),
    ])
    expect(subagents(runEnded)[0]).toMatchObject({ activity: null, state: 'running' })

    const settled = reduce(runEnded, announced({ running: false, outcome: 'done', endedAt: 8 }))
    expect(subagents(settled)[0]).toMatchObject({
      activity: null,
      state: 'done',
      startedAt: 4,
      endedAt: 8,
    })
  })

  it('uses the run it saw until the row reports the child', () => {
    const early = fold(loaded([session(DESK)]), [
      childFrame(null, 5),
      childFrame({ kind: 'end', end: { outcome: 'error', error: 'boom', reply: null } }, 9),
    ])
    expect(subagents(early)[0]).toMatchObject({ state: 'error', startedAt: 5, endedAt: 9 })
  })

  it('reports exactly the subagents whose view changed', () => {
    const spawned = fold(loaded([session(DESK)]), [announced({ title: 'pong-check' })])
    expect(changedSubagents(loaded([session(DESK)]), spawned)).toEqual([
      expect.objectContaining({ sessionKey: CHILD, label: 'pong-check' }),
    ])

    const running = reduce(spawned, childFrame(null, 5))
    expect(changedSubagents(spawned, running)).toEqual([
      expect.objectContaining({ sessionKey: CHILD, state: 'running' }),
    ])

    const parentStreams = reduce(
      running,
      chat(1, { state: 'delta', deltaText: 'Hi', message: assistantText('Hi') }),
    )
    expect(changedSubagents(running, parentStreams)).toEqual([])
  })

  it('registers a child from its frames before its row arrives', () => {
    const early = reduce(loaded([session(DESK)]), childFrame(null, 5))
    expect(subagents(early)).toEqual([
      expect.objectContaining({ sessionKey: CHILD, label: 'subagent:1', state: 'running' }),
    ])
    const named = reduce(early, announced({ title: 'pong-check' }))
    expect(subagents(named)[0]?.label).toBe('pong-check')
  })

  it('seeds children from sessions.list rows and settles their stale runs', () => {
    const running = fold(loaded([session(DESK)]), [childFrame(null, 5)])
    const seeded = reduce(running, {
      type: 'subagents-loaded',
      parentKey: DESK,
      at: 20,
      sessions: parseSessions({
        sessions: [
          { key: CHILD, spawnedBy: DESK, label: 'pong-check', status: 'done', endedAt: 18 },
          {
            key: 'agent:chief:subagent:2',
            label: 'older',
            model: 'model-a',
            status: 'failed',
            startedAt: 1,
            endedAt: 2,
          },
        ],
      }),
    })
    expect(subagents(seeded)).toEqual([
      {
        sessionKey: 'agent:chief:subagent:2',
        parentSessionKey: DESK,
        label: 'older',
        model: 'model-a',
        activity: null,
        state: 'error',
        startedAt: 1,
        endedAt: 2,
      },
      expect.objectContaining({ sessionKey: CHILD, state: 'done', startedAt: 5, endedAt: 18 }),
    ])
    expect(recentRuns(seeded)[0]).toMatchObject({
      sessionKey: CHILD,
      state: 'done',
      endedAt: 20,
    })
  })

  it('ends a finished child with no times at its last update instead of counting up', () => {
    const seeded = reduce(loaded([session(DESK)]), {
      type: 'subagents-loaded',
      parentKey: DESK,
      at: 20,
      sessions: parseSessions({
        sessions: [
          { key: CHILD, spawnedBy: DESK, label: 'old', hasActiveRun: false, updatedAt: 7 },
        ],
      }),
    })
    expect(subagents(seeded)[0]).toMatchObject({ state: 'done', startedAt: 7, endedAt: 7 })
  })

  it('groups children by parent and keeps the newest fifty of each', () => {
    const rows = (parent: string, count: number) =>
      Array.from({ length: count }, (_, n) =>
        session(`${parent}:subagent:${String(n)}`, { parentKey: parent, startedAt: n }),
      )
    const state = fold(initialState, [
      { type: 'subagents-loaded', parentKey: DESK, at: 0, sessions: rows(DESK, 55) },
      { type: 'subagents-loaded', parentKey: BRIEFING, at: 0, sessions: rows(BRIEFING, 2) },
    ])
    const list = subagents(state)
    const ofDesk = list.filter((subagent) => subagent.parentSessionKey === DESK)
    expect(ofDesk).toHaveLength(50)
    expect(ofDesk[0]?.startedAt).toBe(5)
    expect(ofDesk.at(-1)?.startedAt).toBe(54)
    expect(list.filter((subagent) => subagent.parentSessionKey === BRIEFING)).toHaveLength(2)
  })

  it('keeps children out of the session index', () => {
    const state = fold(loaded([session(DESK), session(CHILD, { parentKey: DESK, unread: true })]), [
      announced({ unread: true, running: true }),
    ])
    expect(toIndex(state).sessions.map((s) => s.key)).toEqual([DESK])
    expect(toIndex(state).agents[0]).toMatchObject({ status: 'idle', unread: 0 })
    expect(subagents(state).map((s) => s.sessionKey)).toEqual([CHILD])
  })
})
