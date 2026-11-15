import { describe, expect, it } from 'vitest'
import type { Message } from '../../shared/assistant'
import { buildTimeline, firstUnreadId, type TimelineItem } from './timeline'

const at = (day: number, hour: number, minute: number) =>
  new Date(2026, 10, day, hour, minute).getTime()

const now = at(15, 18, 0)

const message = (id: string, role: Message['role'], timestamp: number): Message => ({
  id,
  role,
  text: id,
  timestamp,
  attachments: [],
  error: false,
})

const build = (messages: Message[], unread: string | null = null) =>
  buildTimeline({
    entries: messages.map((m) => ({ message: m, delivery: { state: 'delivered' } })),
    firstUnreadId: unread,
    run: null,
    now,
  })

const describeItem = (item: TimelineItem) =>
  item.kind === 'day-stamp'
    ? `stamp ${item.label}`
    : item.kind === 'bubble' || item.kind === 'system-line'
      ? `${item.kind} ${item.message.id}`
      : item.kind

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
