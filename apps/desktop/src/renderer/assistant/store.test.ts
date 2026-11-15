import { describe, expect, it } from 'vitest'
import type { Agent, AssistantIndex, Message, Run, Session } from '../../shared/assistant'
import {
  applyPush,
  initialState,
  selectAgents,
  selectBriefingSessions,
  selectBriefingUnread,
  selectTimeline,
  type AssistantState,
  type StoreEvent,
} from './store'

const agent = (id: string, isDefault = false): Agent => ({
  id,
  name: id,
  emoji: null,
  isDefault,
  status: 'idle',
  unread: 0,
})

const session = (key: string, agentId: string, extra: Partial<Session> = {}): Session => ({
  key,
  agentId,
  title: key,
  preview: '',
  updatedAt: 1,
  unread: false,
  running: false,
  briefing: false,
  ...extra,
})

const message = (id: string, role: Message['role'], text: string, timestamp: number): Message => ({
  id,
  role,
  text,
  timestamp,
  attachments: [],
  error: false,
})

const run = (state: Run['state'], draft: string, progress: string | null = null): Run => ({
  runId: 'run-1',
  sessionKey: 'agent:chief:main',
  agentId: 'chief',
  state,
  startedAt: 1000,
  endedAt: state === 'running' ? null : 2000,
  progress,
  draft,
  error: null,
})

const index: AssistantIndex = {
  connection: { kind: 'connected', serverVersion: '1' },
  agents: [agent('research'), agent('chief', true), agent('briefing')],
  sessions: [
    session('agent:chief:main', 'chief', { updatedAt: 30 }),
    session('agent:chief:old', 'chief', { updatedAt: 10, unread: true }),
    session('agent:research:scan', 'research', { updatedAt: 20, unread: true }),
    session('agent:research:notes', 'research', { updatedAt: 5, unread: true }),
    session('agent:briefing:cron:morning', 'briefing', { briefing: true, unread: true }),
    session('agent:briefing:cron:evening', 'briefing', { briefing: true, updatedAt: 40 }),
  ],
  routines: [],
}

function reduce(...events: StoreEvent[]): AssistantState {
  return events.reduce(applyPush, initialState)
}

const transcript = (sessionKey: string, messages: Message[]): StoreEvent => ({
  type: 'transcript',
  sessionKey,
  transcript: { status: 'ready', messages },
})

const kinds = (state: AssistantState) => selectTimeline(state, 0).map((item) => item.kind)

describe('applyPush', () => {
  it('opens the default agent on its newest session when the first index arrives', () => {
    const state = reduce({ type: 'index', index })
    expect(state.view).toMatchObject({
      kind: 'agent',
      agentId: 'chief',
      session: { key: 'agent:chief:main' },
    })
  })

  it('shows the streamed draft while a run is active and the final message in its place', () => {
    const key = 'agent:chief:main'
    const streaming = reduce(
      { type: 'index', index },
      transcript(key, [message('u1', 'user', 'plan my week', 500)]),
      { type: 'run', run: run('running', 'Here is', 'Reading calendar') },
    )
    const live = selectTimeline(streaming, 0).at(-1)
    expect(live).toMatchObject({
      kind: 'streaming-run',
      run: { draft: 'Here is', progress: 'Reading calendar' },
    })

    const final = applyPush(streaming, {
      type: 'message',
      sessionKey: key,
      message: message('a1', 'assistant', 'Here is your week.', 1500),
    })
    const items = selectTimeline(final, 0)
    expect(items.some((item) => item.kind === 'streaming-run')).toBe(false)
    expect(items.at(-1)).toMatchObject({
      kind: 'bubble',
      message: { text: 'Here is your week.' },
    })

    const settled = applyPush(final, { type: 'run', run: run('done', 'Here is your week.') })
    expect(kinds(settled)).toEqual(kinds(final))
  })

  it('drops the draft when the run ends without a final message', () => {
    const state = reduce(
      { type: 'index', index },
      transcript('agent:chief:main', []),
      { type: 'run', run: run('running', 'partial') },
      { type: 'run', run: run('aborted', 'partial') },
    )
    expect(kinds(state)).not.toContain('streaming-run')
  })

  it('counts unread sessions per agent, ignoring briefings and the open session', () => {
    const counts = (state: AssistantState) =>
      Object.fromEntries(selectAgents(state).map((a) => [a.id, a.unread]))
    const state = reduce({ type: 'index', index })
    expect(counts(state)).toEqual({ chief: 1, research: 2, briefing: 0 })
    expect(selectAgents(state)[0]?.id).toBe('chief')

    const reading = applyPush(state, { type: 'select-session', sessionKey: 'agent:research:scan' })
    expect(counts(reading)).toEqual({ chief: 1, research: 1, briefing: 0 })
  })

  it('lists only briefing sessions in the briefings inbox, newest first', () => {
    const state = reduce({ type: 'index', index })
    expect(selectBriefingSessions(state).map((s) => s.key)).toEqual([
      'agent:briefing:cron:evening',
      'agent:briefing:cron:morning',
    ])
    expect(selectBriefingUnread(state)).toBe(1)

    const reading = applyPush(state, {
      type: 'open-session',
      sessionKey: 'agent:briefing:cron:morning',
    })
    expect(reading.view).toMatchObject({ kind: 'briefings' })
    expect(selectBriefingUnread(reading)).toBe(0)
  })

  it('places the NEW divider above the replies that arrived since the user last spoke', () => {
    const key = 'agent:chief:old'
    const state = reduce(
      { type: 'index', index },
      { type: 'select-session', sessionKey: key },
      transcript(key, [
        message('u1', 'user', 'draft the memo', 100),
        message('a1', 'assistant', 'On it', 200),
        message('a2', 'assistant', 'Done', 300),
      ]),
    )
    expect(kinds(state)).toEqual(['day-stamp', 'bubble', 'new-divider', 'bubble', 'bubble'])

    const later = applyPush(state, {
      type: 'message',
      sessionKey: key,
      message: message('a3', 'assistant', 'One more thing', 400),
    })
    expect(kinds(later).filter((kind) => kind === 'new-divider')).toHaveLength(1)
  })

  it('shows a sent message immediately and once after the Gateway echoes it', () => {
    const key = 'agent:chief:main'
    const pending = reduce({ type: 'index', index }, transcript(key, []), {
      type: 'outbox-add',
      sessionKey: key,
      message: message('local-1', 'user', 'hello', 100),
    })
    expect(selectTimeline(pending, 0).at(-1)).toMatchObject({
      kind: 'bubble',
      delivery: { state: 'sending' },
    })

    const echoed = applyPush(pending, {
      type: 'message',
      sessionKey: key,
      message: message('m-1', 'user', 'hello', 101),
    })
    const bubbles = selectTimeline(echoed, 0).filter((item) => item.kind === 'bubble')
    expect(bubbles).toHaveLength(1)
    expect(bubbles[0]).toMatchObject({ key: 'm-1', delivery: { state: 'delivered' } })
  })

  it('turns a new chat into a real session once its first message is delivered', () => {
    const key = 'agent:research:maru-1'
    const draft = reduce(
      { type: 'index', index },
      { type: 'new-chat', agentId: 'research' },
      { type: 'outbox-add', sessionKey: key, message: message('local-1', 'user', 'scan', 1) },
    )
    expect(draft.view).toMatchObject({ session: { kind: 'draft', key } })

    const started = applyPush(draft, {
      type: 'outbox-settled',
      sessionKey: key,
      messageId: 'local-1',
      delivery: { state: 'delivered' },
    })
    expect(started.view).toMatchObject({ session: { kind: 'existing', key } })
  })
})
