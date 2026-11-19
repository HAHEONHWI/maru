import { describe, expect, it } from 'vitest'
import { withDirectGroupPreamble } from '../../shared/groupRouting'
import { NOTIFICATION_DEFAULTS } from '../../shared/notifications'
import {
  describeNotice,
  gateNotice,
  IDLE,
  NOTICE_BURST_MS,
  NOTICE_GRACE_MS,
  NOTICE_SETTLE_MS,
  plainFirstLine,
  reduceTurn,
  turnSignals,
  type Notice,
  type TurnNotice,
  type TurnPhase,
  type TurnSignal,
} from './notices'
import { sessionRecord, type ChatEvent, type SessionFields, type SessionRecord } from './parse'
import { initialState, reduce, type AssistantEvent, type AssistantState } from './state'

const DESK = 'agent:chief:desk'
const BRIEFING = 'agent:brief:cron:job-1'
const CHILD = 'agent:chief:subagent:1'
const GROUP = 'agent:chief:group-desk'

/** Feeds timed signals to one session's turn and collects every notice it emits. */
function turn(steps: [number, TurnSignal][], from: TurnPhase = IDLE) {
  let phase = from
  const notices: { at: number; notice: TurnNotice }[] = []
  for (const [at, signal] of steps) {
    const step = reduceTurn(phase, signal, at)
    phase = step.phase
    for (const notice of step.notices) notices.push({ at, notice })
  }
  return { phase, notices }
}

const started: TurnSignal = { type: 'turn-started' }
const internal: TurnSignal = { type: 'turn-started', cause: 'internal' }
const reply = (text: string): TurnSignal => ({ type: 'reply', text })
const ended = (reply: string | null = null, outcome: 'done' | 'error' | 'aborted' = 'done') =>
  ({ type: 'turn-ended', outcome, reply }) as const
const tick: TurnSignal = { type: 'tick' }
const asks: TurnSignal = { type: 'needs-input' }

describe('reduceTurn', () => {
  it('coalesces progress messages and the final into one notice after the turn settles', () => {
    const { notices } = turn([
      [0, started],
      [100, reply('Looking into it')],
      [400, reply('Here is the plan')],
      [500, ended()],
      [500 + NOTICE_SETTLE_MS - 1, tick],
      [500 + NOTICE_SETTLE_MS, tick],
    ])
    expect(notices).toEqual([
      { at: 500 + NOTICE_SETTLE_MS, notice: { kind: 'done', body: 'Here is the plan' } },
    ])
  })

  it('drops a delivery mirror and a second end signal that arrive after the notice', () => {
    const { notices } = turn([
      [0, started],
      [100, ended('Done')],
      [100 + NOTICE_SETTLE_MS, tick],
      [2_000, reply('Done')],
      [2_100, ended()],
      [2_100 + NOTICE_SETTLE_MS, tick],
    ])
    expect(notices.map((entry) => entry.notice)).toEqual([{ kind: 'done', body: 'Done' }])
  })

  it('lets a mirror inside the settle window refine the body', () => {
    const { notices } = turn([
      [0, started],
      [100, ended('draft text')],
      [300, reply('Final text')],
      [100 + NOTICE_SETTLE_MS, tick],
    ])
    expect(notices.map((entry) => entry.notice)).toEqual([{ kind: 'done', body: 'Final text' }])
  })

  it('notifies a reply that arrives outside any turn, and again after the grace period', () => {
    const { notices } = turn([
      [0, reply('Three things today')],
      [NOTICE_SETTLE_MS, tick],
      [NOTICE_SETTLE_MS + NOTICE_GRACE_MS - 1, reply('Three things today')],
      [NOTICE_SETTLE_MS + NOTICE_GRACE_MS, reply('Evening summary')],
      [2 * NOTICE_SETTLE_MS + NOTICE_GRACE_MS, tick],
    ])
    expect(notices.map((entry) => entry.notice.body)).toEqual([
      'Three things today',
      'Evening summary',
    ])
  })

  it('ends the grace period when a new turn starts', () => {
    const { notices } = turn([
      [0, ended('First')],
      [NOTICE_SETTLE_MS, tick],
      [1_000, started],
      [1_200, ended('Second')],
      [1_200 + NOTICE_SETTLE_MS, tick],
    ])
    expect(notices.map((entry) => entry.notice.body)).toEqual(['First', 'Second'])
  })

  it('sends the pending notice at once when the next turn starts after the burst window', () => {
    const at = NOTICE_BURST_MS + 200
    const { notices, phase } = turn([
      [0, ended('First')],
      [at, started],
    ])
    expect(notices).toEqual([{ at, notice: { kind: 'done', body: 'First' } }])
    expect(phase.kind).toBe('running')
  })

  it('drops a settling notice when the next turn starts inside the burst window', () => {
    const { notices } = turn([
      [0, ended('First')],
      [100, started],
      [150, ended('Second')],
      [150 + NOTICE_SETTLE_MS, tick],
    ])
    expect(notices.map((entry) => entry.notice.body)).toEqual(['Second'])
  })

  it('says nothing for a turn started by an internal message, including its reply', () => {
    const quiet = turn([
      [0, internal],
      [50, reply('ack from the other bot')],
      [100, ended('ack from the other bot')],
      [100 + NOTICE_SETTLE_MS, tick],
    ])
    expect(quiet.notices).toEqual([])

    const later = turn([
      [0, internal],
      [50, ended('hidden')],
      [200, started],
      [250, ended('Visible reply')],
      [250 + NOTICE_SETTLE_MS, tick],
    ])
    expect(later.notices.map((entry) => entry.notice.body)).toEqual(['Visible reply'])
  })

  it('sends a pending notice on the next signal when its timer is late', () => {
    const { notices } = turn([
      [0, ended('Late timer')],
      [5_000, reply('Late timer')],
    ])
    expect(notices).toEqual([{ at: 5_000, notice: { kind: 'done', body: 'Late timer' } }])
  })

  it('says nothing for an aborted turn', () => {
    const { notices, phase } = turn([
      [0, started],
      [100, reply('Partial')],
      [200, ended(null, 'aborted')],
      [200 + NOTICE_SETTLE_MS, tick],
    ])
    expect(notices).toEqual([])
    expect(phase).toEqual(IDLE)
  })

  it('reports a failed turn with the candidate body', () => {
    const { notices } = turn([
      [0, started],
      [50, reply('Trying the build')],
      [100, ended(null, 'error')],
      [100 + NOTICE_SETTLE_MS, tick],
    ])
    expect(notices.map((entry) => entry.notice)).toEqual([
      { kind: 'error', body: 'Trying the build' },
    ])
  })

  it('still notifies a reply that lands after a turn ended with nothing to show', () => {
    const { notices } = turn([
      [0, started],
      [100, ended()],
      [100 + NOTICE_SETTLE_MS, tick],
      [2_000, reply('The answer')],
      [2_000 + NOTICE_SETTLE_MS, tick],
    ])
    expect(notices.map((entry) => entry.notice)).toEqual([
      { kind: 'done', body: null },
      { kind: 'done', body: 'The answer' },
    ])
  })

  it('asks for input at once while the turn runs, and keeps one notice when the ask follows the end', () => {
    const asking = turn([
      [0, started],
      [100, reply('Which file should I edit?')],
      [200, asks],
    ])
    expect(asking.notices).toEqual([
      { at: 200, notice: { kind: 'needs-input', body: 'Which file should I edit?' } },
    ])
    expect(asking.phase.kind).toBe('running')

    const merged = turn([
      [0, started],
      [100, ended('Which file?')],
      [300, asks],
      [100 + NOTICE_SETTLE_MS, tick],
      [2_000, asks],
    ])
    expect(merged.notices.map((entry) => entry.notice)).toEqual([
      { kind: 'needs-input', body: 'Which file?' },
    ])
  })
})

const loaded = (records: SessionRecord[]): AssistantState =>
  reduce(initialState, {
    type: 'index-loaded',
    agents: [
      { id: 'chief', name: 'Chief', emoji: null, title: null, isDefault: true },
      { id: 'brief', name: 'Briefer', emoji: null, title: null, isDefault: false },
    ],
    sessions: records,
    routines: [],
    at: 0,
  })

const session = (key: string, fields: SessionFields = {}) =>
  sessionRecord(key, key.split(':')[1] ?? '', fields)

const changed = (key: string, fields: SessionFields): AssistantEvent => ({
  type: 'session-changed',
  change: { kind: 'updated', key, agentId: 'chief', fields },
})

const chat = (seq: number, frame: Partial<ChatEvent>): AssistantEvent => ({
  type: 'chat',
  at: 10,
  event: { runId: 'r1', sessionKey: DESK, seq, ...frame } as ChatEvent,
})

const assistantText = (text: string) => ({
  role: 'assistant',
  content: [{ type: 'text', text }],
  timestamp: 1,
})

/** The signals each event in turn produces. */
function signalsOf(start: AssistantState, events: AssistantEvent[]) {
  let state = start
  return events.map((event) => {
    const next = reduce(state, event)
    const signals = turnSignals(state, next)
    state = next
    return signals
  })
}

describe('turnSignals', () => {
  it('starts a turn when a run starts and ends it with the final text', () => {
    const signals = signalsOf(loaded([session(DESK)]), [
      chat(1, { state: 'delta', deltaText: 'Hel', message: assistantText('Hel') }),
      chat(2, { state: 'delta', deltaText: 'lo', message: assistantText('Hello') }),
      chat(3, { state: 'final', message: assistantText('Hello there') }),
    ])
    expect(signals).toEqual([
      [{ sessionKey: DESK, signal: { type: 'turn-started' } }],
      [],
      [
        {
          sessionKey: DESK,
          signal: { type: 'turn-ended', outcome: 'done', reply: 'Hello there' },
        },
      ],
    ])
  })

  it('starts and ends a turn first seen at its end', () => {
    const [signals] = signalsOf(loaded([session(DESK)]), [
      chat(1, { state: 'final', message: assistantText('Done already') }),
    ])
    expect(signals).toEqual([
      { sessionKey: DESK, signal: { type: 'turn-started' } },
      { sessionKey: DESK, signal: { type: 'turn-ended', outcome: 'done', reply: 'Done already' } },
    ])
  })

  it('follows a session row and a Worker row through running and done or failed', () => {
    const signals = signalsOf(loaded([session(DESK)]), [
      changed(DESK, { running: true }),
      changed(DESK, { running: false, outcome: 'error' }),
      changed(CHILD, { parentKey: DESK, running: true }),
      changed(CHILD, { running: false, outcome: 'done' }),
    ])
    expect(signals).toEqual([
      [{ sessionKey: DESK, signal: { type: 'turn-started' } }],
      [{ sessionKey: DESK, signal: { type: 'turn-ended', outcome: 'error', reply: null } }],
      [{ sessionKey: CHILD, signal: { type: 'turn-started' } }],
      [{ sessionKey: CHILD, signal: { type: 'turn-ended', outcome: 'done', reply: null } }],
    ])
  })

  it('takes the row preview as the reply when no chat frames arrive for the session', () => {
    const signals = signalsOf(loaded([session(DESK)]), [
      changed(DESK, { running: true }),
      changed(DESK, { running: false, outcome: 'done', preview: 'Report is ready' }),
    ])
    expect(signals[1]).toEqual([
      {
        sessionKey: DESK,
        signal: { type: 'turn-ended', outcome: 'done', reply: 'Report is ready' },
      },
    ])
  })

  it('ignores the row preview once chat frames describe the turn', () => {
    const signals = signalsOf(loaded([session(DESK)]), [
      chat(1, { state: 'final', message: assistantText('NO_REPLY') }),
      changed(DESK, { running: true }),
      changed(DESK, { running: false, outcome: 'done', preview: 'Old preview' }),
    ])
    expect(signals[2]).toEqual([
      { sessionKey: DESK, signal: { type: 'turn-ended', outcome: 'done', reply: null } },
    ])
  })

  it('asks for input when a known session starts needing the user, not when it loads that way', () => {
    const [first] = signalsOf(initialState, [
      {
        type: 'index-loaded',
        agents: [],
        sessions: [session(DESK, { attention: 'needs-user' })],
        routines: [],
        at: 0,
      },
    ])
    expect(first).toEqual([])
    const [later] = signalsOf(loaded([session(DESK)]), [changed(DESK, { attention: 'needs-user' })])
    expect(later).toEqual([{ sessionKey: DESK, signal: { type: 'needs-input' } }])
  })
})

describe('describeNotice', () => {
  const state = reduce(
    reduce(
      loaded([session(DESK, { title: 'Desk' }), session(BRIEFING)]),
      changed(CHILD, { parentKey: DESK, title: 'pong-check' }),
    ),
    changed(GROUP, { parentKey: DESK, title: 'Desk group' }),
  )

  it('titles a reply with its bot and opens its chat', () => {
    expect(describeNotice(state, DESK, { kind: 'done', body: '## Plan\nStep one' })).toEqual({
      kind: 'reply',
      agentId: 'chief',
      title: 'Chief',
      body: 'Plan',
      sessionKey: DESK,
    })
    expect(describeNotice(state, DESK, { kind: 'done', body: null })).toBeNull()
    expect(describeNotice(state, DESK, { kind: 'done', body: '\n  \n' })).toBeNull()
  })

  it('opens a routine reply in its bot main chat', () => {
    for (const key of [BRIEFING, 'agent:brief:briefing']) {
      expect(describeNotice(state, key, { kind: 'done', body: 'Morning' })).toMatchObject({
        kind: 'reply',
        agentId: 'brief',
        sessionKey: 'agent:brief:main',
      })
    }
  })

  it('has nothing to say for a NO_REPLY turn', () => {
    expect(
      describeNotice(state, 'agent:brief:briefing', { kind: 'done', body: 'NO_REPLY' }),
    ).toBeNull()
    expect(describeNotice(state, DESK, { kind: 'done', body: 'HEARTBEAT_OK' })).toBeNull()
  })

  it('treats a parented group chat as that chat, not a Worker', () => {
    expect(describeNotice(state, GROUP, { kind: 'done', body: 'The notes are ready' })).toEqual({
      kind: 'reply',
      agentId: 'chief',
      title: 'Chief',
      body: 'The notes are ready',
      sessionKey: GROUP,
    })
    expect(describeNotice(state, GROUP, { kind: 'done', body: null })).toBeNull()
  })

  it('reports a Worker under its parent bot and opens the parent chat', () => {
    const base = { agentId: 'chief', title: 'Chief', sessionKey: DESK }
    expect(describeNotice(state, CHILD, { kind: 'done', body: null })).toEqual({
      ...base,
      kind: 'worker-done',
      body: 'Worker finished: pong-check',
    })
    expect(describeNotice(state, CHILD, { kind: 'error', body: 'boom' })).toEqual({
      ...base,
      kind: 'worker-failed',
      body: 'Worker failed: pong-check',
    })
    expect(describeNotice(state, CHILD, { kind: 'needs-input', body: null })).toMatchObject({
      kind: 'needs-input',
      sessionKey: DESK,
    })
  })

  it('asks for input with the question when there is one', () => {
    expect(describeNotice(state, DESK, { kind: 'needs-input', body: 'Which file?' })?.body).toBe(
      'Which file?',
    )
    expect(describeNotice(state, DESK, { kind: 'needs-input', body: null })?.body).toBe(
      'Needs your input',
    )
  })

  it('shows only the typed text of a group post and a direct post', () => {
    const typed = 'Plan the launch.\nThen the budget.'
    const group = [
      '[Maru group: Desk]',
      'You are the coordinator for this group chat.',
      'Members (coordinator first):',
      '- chief (Chief) [coordinator]',
      'User message:',
      typed,
    ].join('\n')
    const direct = withDirectGroupPreamble(
      { id: 'desk', name: 'Desk' },
      [{ id: 'chief', name: 'Chief', displayName: 'Chief' }],
      'p1',
      typed,
    )
    expect(describeNotice(state, DESK, { kind: 'done', body: group })?.body).toBe(
      'Plan the launch.',
    )
    expect(describeNotice(state, DESK, { kind: 'done', body: direct })?.body).toBe(
      'Plan the launch.',
    )
  })
})

describe('gateNotice', () => {
  const notice: Notice = {
    kind: 'reply',
    agentId: 'chief',
    title: 'Chief',
    body: 'Here is the plan',
    sessionKey: DESK,
  }
  const context = { settings: NOTIFICATION_DEFAULTS, focused: false, openKey: DESK }

  it('shows a notice while the window is in the background, even for the open chat', () => {
    expect(gateNotice(notice, context)).toEqual({
      title: 'Chief',
      body: 'Here is the plan',
      sessionKey: DESK,
      silent: false,
    })
  })

  it('shows a notice for another chat while the window is focused', () => {
    expect(
      gateNotice(notice, { ...context, focused: true, openKey: 'agent:research:main' }),
    ).not.toBeNull()
  })

  it('hides a notice for the chat the user is looking at', () => {
    expect(gateNotice(notice, { ...context, focused: true })).toBeNull()
  })

  it('shows nothing when notifications are off or the bot is muted', () => {
    const off = { ...NOTIFICATION_DEFAULTS, enabled: false }
    const muted = { ...NOTIFICATION_DEFAULTS, mutedAgents: ['chief'] }
    expect(gateNotice(notice, { ...context, settings: off })).toBeNull()
    expect(gateNotice(notice, { ...context, settings: muted })).toBeNull()
  })

  it('shows nothing when the chat itself is muted', () => {
    const muted = { ...NOTIFICATION_DEFAULTS, mutedGroups: [DESK] }
    expect(gateNotice(notice, { ...context, settings: muted })).toBeNull()
    expect(
      gateNotice({ ...notice, sessionKey: GROUP }, { ...context, settings: muted }),
    ).not.toBeNull()
  })

  it('hides the preview and the sound when they are off', () => {
    const quiet = { ...NOTIFICATION_DEFAULTS, preview: false, sound: false }
    expect(gateNotice(notice, { ...context, settings: quiet })).toEqual({
      title: 'Chief',
      body: 'New message',
      sessionKey: DESK,
      silent: true,
    })
    expect(
      gateNotice(
        { ...notice, kind: 'worker-failed', body: 'Worker failed: pong-check' },
        { ...context, settings: quiet },
      )?.body,
    ).toBe('Worker failed')
  })
})

describe('plainFirstLine', () => {
  it('strips Markdown from the first line with text', () => {
    expect(plainFirstLine('\n\n# **Weekly** _summary_')).toBe('Weekly summary')
    expect(plainFirstLine('> - Read [the notes](https://example.com) and `npm test`')).toBe(
      'Read the notes and npm test',
    )
    expect(plainFirstLine('1. First step\n2. Second')).toBe('First step')
    expect(plainFirstLine('```ts\nconst a = 1\n```')).toBe('const a = 1')
    expect(plainFirstLine('---\nAfter the rule')).toBe('After the rule')
  })

  it('keeps underscores and asterisks inside words', () => {
    expect(plainFirstLine('Renamed snake_case_name and 2*3*4')).toBe(
      'Renamed snake_case_name and 2*3*4',
    )
  })

  it('cuts a long line to the notice length with an ellipsis', () => {
    const line = plainFirstLine('x'.repeat(300))
    expect(line).toHaveLength(120)
    expect(line.endsWith('…')).toBe(true)
  })
})
