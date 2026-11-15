import { describe, expect, it } from 'vitest'
import type { Message, Run, RunStep, Subagent } from '../../shared/assistant'
import { buildTimeline, firstUnreadId, type TimelineItem, type Work } from './timeline'

const at = (day: number, hour: number, minute: number, second = 0) =>
  new Date(2026, 10, day, hour, minute, second).getTime()

const now = at(15, 18, 0)

const message = (id: string, role: Message['role'], timestamp: number): Message => ({
  id,
  role,
  text: id,
  timestamp,
  attachments: [],
  error: false,
  tool: null,
})

const toolMessage = (id: string, timestamp: number): Message => ({
  ...message(id, 'tool', timestamp),
  tool: { tool: 'exec', title: `Exec ${id}`, input: `echo ${id}`, output: id },
})

const step = (id: string): RunStep => ({
  id,
  tool: 'exec',
  title: `Exec ${id}`,
  status: 'running',
  startedAt: 0,
  endedAt: null,
  input: null,
  output: null,
})

const run = (startedAt: number, extra: Partial<Run> = {}): Run => ({
  runId: 'run-1',
  sessionKey: 'agent:chief:main',
  agentId: 'chief',
  state: 'running',
  startedAt,
  endedAt: null,
  progress: null,
  draft: '',
  error: null,
  steps: [],
  ...extra,
})

const subagent = (key: string, startedAt: number): Subagent => ({
  sessionKey: key,
  parentSessionKey: 'agent:chief:main',
  label: key,
  model: null,
  activity: null,
  state: 'running',
  startedAt,
  endedAt: null,
})

const build = (
  messages: Message[],
  unread: string | null = null,
  extra: { run?: Run; subagents?: Subagent[] } = {},
) =>
  buildTimeline({
    entries: messages.map((m) => ({ message: m, delivery: { state: 'delivered' } })),
    firstUnreadId: unread,
    run: extra.run ?? null,
    draft: null,
    subagents: extra.subagents ?? [],
    now,
  })

const describeItem = (item: TimelineItem) =>
  item.kind === 'day-stamp'
    ? `stamp ${item.label}`
    : item.kind === 'bubble' || item.kind === 'system-line'
      ? `${item.kind} ${item.message.id}`
      : item.kind

const works = (items: TimelineItem[]): Work[] =>
  items.flatMap((item) => (item.kind === 'work' ? [item.work] : []))

const stepIds = (work: Work | undefined) => work?.steps.map((s) => s.id)

describe('buildTimeline', () => {
  it('stamps the first message, gaps over half an hour, and new days', () => {
    const items = build([
      message('a', 'user', at(14, 21, 5)),
      message('b', 'assistant', at(15, 9, 0)),
      message('c', 'user', at(15, 9, 20)),
      message('d', 'assistant', at(15, 16, 33)),
    ])
    expect(items.map(describeItem)).toEqual([
      'stamp Yesterday 9:05 PM',
      'bubble a',
      'stamp Today 9:00 AM',
      'bubble b',
      'bubble c',
      'stamp Today 4:33 PM',
      'bubble d',
    ])
  })

  it('labels older days by weekday and then by date', () => {
    const items = build([message('a', 'user', at(1, 8, 0)), message('b', 'user', at(12, 8, 0))])
    expect(items.map(describeItem)).toEqual([
      'stamp Nov 1, 8:00 AM',
      'bubble a',
      'stamp Thursday 8:00 AM',
      'bubble b',
    ])
  })

  it('renders system messages as centered lines and the NEW divider above the first unread', () => {
    const items = build(
      [
        message('a', 'user', at(15, 10, 0)),
        message('handoff', 'system', at(15, 10, 1)),
        message('b', 'assistant', at(15, 10, 2)),
      ],
      'b',
    )
    expect(items.map(describeItem)).toEqual([
      'stamp Today 10:00 AM',
      'bubble a',
      'system-line handoff',
      'new-divider',
      'bubble b',
    ])
  })
})

describe('buildTimeline work items', () => {
  it('folds saved tool messages into one finished work item between question and reply', () => {
    const items = build([
      message('u1', 'user', at(15, 10, 0, 0)),
      toolMessage('t1', at(15, 10, 0, 5)),
      toolMessage('t2', at(15, 10, 0, 12)),
      message('a1', 'assistant', at(15, 10, 0, 21)),
    ])
    expect(items.map(describeItem)).toEqual([
      'stamp Today 10:00 AM',
      'bubble u1',
      'work',
      'bubble a1',
    ])
    expect(works(items)[0]).toMatchObject({
      state: 'done',
      startedAt: at(15, 10, 0, 0),
      endedAt: at(15, 10, 0, 21),
    })
    expect(works(items)[0]?.steps).toMatchObject([
      { id: 't1', tool: 'exec', title: 'Exec t1', input: 'echo t1', output: 't1', status: 'done' },
      { id: 't2' },
    ])
  })

  it('shows the live run under the latest question in place of that turn’s saved tool messages', () => {
    const items = build(
      [
        message('u1', 'user', at(15, 9, 0)),
        toolMessage('old', at(15, 9, 1)),
        message('a1', 'assistant', at(15, 9, 2)),
        message('u2', 'user', at(15, 10, 0)),
        toolMessage('saved', at(15, 10, 1)),
      ],
      null,
      { run: run(at(15, 10, 0, 1), { steps: [step('live-1'), step('live-2')] }) },
    )
    expect(items.map(describeItem)).toEqual([
      'stamp Today 9:00 AM',
      'bubble u1',
      'work',
      'bubble a1',
      'stamp Today 10:00 AM',
      'bubble u2',
      'work',
    ])
    const [history, live] = works(items)
    expect(stepIds(history)).toEqual(['old'])
    expect(live).toMatchObject({ state: 'running', endedAt: null })
    expect(stepIds(live)).toEqual(['live-1', 'live-2'])
  })

  it('leaves a finished run out of a newer question', () => {
    const items = build(
      [message('u1', 'user', at(15, 9, 0)), message('u2', 'user', at(15, 10, 0))],
      null,
      { run: run(at(15, 9, 0, 1), { state: 'done', endedAt: at(15, 9, 0, 30) }) },
    )
    expect(items.map(describeItem)).toEqual([
      'stamp Today 9:00 AM',
      'bubble u1',
      'stamp Today 10:00 AM',
      'bubble u2',
    ])
  })

  it('files each subagent under the question it started from', () => {
    const items = build(
      [
        message('u1', 'user', at(15, 9, 0)),
        message('a1', 'assistant', at(15, 9, 5)),
        message('u2', 'user', at(15, 10, 0)),
      ],
      null,
      { subagents: [subagent('second', at(15, 10, 0, 3)), subagent('first', at(15, 9, 0, 2))] },
    )
    expect(works(items).map((work) => work.subagents.map((s) => s.sessionKey))).toEqual([
      ['first'],
      ['second'],
    ])
    expect(works(items).map((work) => work.state)).toEqual(['running', 'running'])
  })

  it('puts the NEW divider above the work item when a tool message is the first unread', () => {
    const items = build(
      [
        message('u1', 'user', at(15, 10, 0)),
        toolMessage('t1', at(15, 10, 1)),
        message('a1', 'assistant', at(15, 10, 2)),
      ],
      't1',
    )
    expect(items.map(describeItem)).toEqual([
      'stamp Today 10:00 AM',
      'bubble u1',
      'new-divider',
      'work',
      'bubble a1',
    ])
  })
})

describe('firstUnreadId', () => {
  const messages = [
    message('u1', 'user', 100),
    message('a1', 'assistant', 200),
    message('u2', 'user', 300),
    message('a2', 'assistant', 400),
    message('a3', 'assistant', 500),
  ]

  it('marks the first reply newer than the last read time', () => {
    expect(firstUnreadId(messages, 250)).toBe('a2')
    expect(firstUnreadId(messages, 150)).toBe('a1')
  })

  it('falls back to the reply block after the last user message', () => {
    expect(firstUnreadId(messages, null)).toBe('a2')
    expect(firstUnreadId(messages.slice(0, 3), null)).toBeNull()
  })

  it('shows no divider when everything is new', () => {
    expect(firstUnreadId(messages.slice(1, 2), null)).toBeNull()
  })
})
