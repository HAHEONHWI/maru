import { describe, expect, it } from 'vitest'
import type { Message, Routine, Session } from '../../shared/assistant'
import {
  agentRoutineSessions,
  diffRoutineEvents,
  filterRoutinesOnly,
  mergeConversationFeed,
  routineRunsFromSession,
} from './conversationFeed'
import { buildTimeline } from './timeline'

const at = (hour: number, minute: number) => new Date(2026, 10, 17, hour, minute).getTime()
const now = at(12, 0)

const message = (
  id: string,
  role: Message['role'],
  text: string,
  timestamp: number,
  extra: Partial<Message> = {},
): Message => ({
  id,
  role,
  text,
  timestamp,
  attachments: [],
  error: false,
  tool: null,
  ...extra,
})

const routines: Routine[] = [
  {
    id: 'job-1',
    name: 'Morning briefing',
    agentId: 'brief',
    enabled: true,
    schedule: 'Weekdays at 8:15 AM',
    cronExpr: '15 8 * * 1-5',
    tz: 'Asia/Seoul',
    nextRunAt: null,
    lastStatus: 'ok',
    sessionKey: 'agent:brief:cron:job-1',
  },
]

describe('routineRunsFromSession', () => {
  it('extracts a card and a quiet Nothing new line from real-shaped cron turns', () => {
    const runs = routineRunsFromSession({
      messages: [
        message('cron-u', 'user', '[cron:job-1 Morning briefing] unattended run…', at(8, 15), {
          provenance: {
            kind: 'internal_system',
            sourceTool: 'cron',
            sourcePromptPrefix: '[cron:job-1 Morning briefing]',
            jobId: 'job-1',
          },
          display: false,
        }),
        message('cron-a', 'assistant', '**Good morning.** Two meetings today.', at(8, 16)),
        message('alert-u', 'user', '[cron:job-2 Alerts] check mail', at(9, 0), {
          provenance: { kind: 'internal_system', sourceTool: 'cron', jobId: 'job-2' },
          display: false,
        }),
        message('alert-a', 'assistant', 'NO_REPLY', at(9, 1)),
      ],
      routines,
      sessionTitle: 'Morning briefing',
      now,
    })
    expect(runs).toHaveLength(2)
    expect(runs[0]).toMatchObject({
      routineName: 'Morning briefing',
      quiet: false,
      output: { id: 'cron-a' },
      preview: 'Good morning. Two meetings today.',
    })
    expect(runs[1]).toMatchObject({ quiet: true, output: null, preview: 'Nothing new' })
  })
})

describe('mergeConversationFeed', () => {
  it('merges routine cards into the bot main timeline by time without changing chat bubbles', () => {
    const mainItems = buildTimeline({
      entries: [
        {
          message: message('u1', 'user', 'plan my day', at(8, 0)),
          delivery: { state: 'delivered' },
        },
        {
          message: message('a1', 'assistant', 'Sure — here is a plan.', at(8, 1)),
          delivery: { state: 'delivered' },
        },
        {
          message: message('u2', 'user', 'thanks', at(10, 0)),
          delivery: { state: 'delivered' },
        },
      ],
      firstUnreadId: null,
      runs: [],
      draft: null,
      subagents: [],
      now,
    })
    const routineRuns = routineRunsFromSession({
      messages: [
        message('cron-u', 'user', '[cron:job-1 Morning briefing] …', at(8, 15), {
          provenance: {
            kind: 'internal_system',
            sourceTool: 'cron',
            jobId: 'job-1',
            sourcePromptPrefix: '[cron:job-1 Morning briefing]',
          },
          display: false,
        }),
        message('cron-a', 'assistant', 'Calendar is clear this morning.', at(8, 16)),
      ],
      routines,
      sessionTitle: 'Morning briefing',
      now,
    })
    const items = mergeConversationFeed({
      mainItems,
      routineRuns,
      localEvents: [
        {
          id: 'local-1',
          agentId: 'brief',
          at: at(8, 30),
          event: {
            kind: 'routine-lifecycle',
            label: 'Routine enabled · Morning briefing',
            rawText: 'Enabled routine Morning briefing',
          },
        },
      ],
      now,
    })
    const sequence = items
      .filter(
        (item) =>
          item.kind === 'bubble' ||
          item.kind === 'briefing-card' ||
          item.kind === 'quiet-line' ||
          item.kind === 'system-event',
      )
      .map((item) => {
        if (item.kind === 'bubble') return `bubble:${item.message.id}`
        if (item.kind === 'briefing-card') return `card:${item.run.routineName}`
        if (item.kind === 'system-event') return `event:${item.event.label}`
        return 'quiet'
      })
    expect(sequence).toEqual([
      'bubble:u1',
      'bubble:a1',
      'card:Morning briefing',
      'event:Routine enabled · Morning briefing',
      'bubble:u2',
    ])
  })

  it('filters to routines only for the Briefings view', () => {
    const mainItems = buildTimeline({
      entries: [
        { message: message('u1', 'user', 'hello', at(8, 0)), delivery: { state: 'delivered' } },
        {
          message: message('a1', 'assistant', 'hi', at(8, 1)),
          delivery: { state: 'delivered' },
        },
      ],
      firstUnreadId: null,
      runs: [],
      draft: null,
      subagents: [],
      now,
    })
    const merged = mergeConversationFeed({
      mainItems,
      routineRuns: [
        {
          id: 'r1',
          at: at(8, 10),
          routineName: 'Alerts',
          output: message('a-r', 'assistant', 'Nothing urgent.', at(8, 10)),
          quiet: false,
          preview: 'Nothing urgent.',
        },
      ],
      localEvents: [],
      now,
    })
    const filtered = filterRoutinesOnly(merged)
    expect(filtered.some((item) => item.kind === 'bubble')).toBe(false)
    expect(filtered.some((item) => item.kind === 'briefing-card')).toBe(true)
  })
})

describe('agentRoutineSessions', () => {
  it('includes briefing sessions and sticky routine session keys for the bot', () => {
    const sessions: Session[] = [
      {
        key: 'agent:brief:main',
        agentId: 'brief',
        title: 'Brief',
        preview: '',
        updatedAt: 1,
        unread: false,
        unreadCount: 0,
        readThrough: null,
        running: false,
        briefing: false,
      },
      {
        key: 'agent:brief:cron:job-1',
        agentId: 'brief',
        title: 'Morning briefing',
        preview: '',
        updatedAt: 2,
        unread: true,
        unreadCount: 1,
        readThrough: null,
        running: false,
        briefing: true,
      },
      {
        key: 'agent:other:cron:x',
        agentId: 'other',
        title: 'Other',
        preview: '',
        updatedAt: 3,
        unread: false,
        unreadCount: 0,
        readThrough: null,
        running: false,
        briefing: true,
      },
    ]
    expect(agentRoutineSessions(sessions, routines, 'brief').map((s) => s.key)).toEqual([
      'agent:brief:cron:job-1',
    ])
  })
})

describe('diffRoutineEvents', () => {
  it('emits created, changed, enabled/disabled, and deleted events without secrets', () => {
    const previous = routines
    const morning = routines[0]
    if (!morning) throw new Error('expected morning routine fixture')
    const next: Routine[] = [
      { ...morning, enabled: false, schedule: 'Weekdays at 9:00 AM', cronExpr: '0 9 * * 1-5' },
      {
        id: 'job-new',
        name: 'Evening check',
        agentId: 'brief',
        enabled: true,
        schedule: 'Daily at 6:00 PM',
        cronExpr: '0 18 * * *',
        tz: 'Asia/Seoul',
        nextRunAt: null,
        lastStatus: null,
        sessionKey: null,
      },
    ]
    const events = diffRoutineEvents(previous, next, at(12, 0), 't')
    const labels = events.map((event) => event.event.label)
    expect(labels).toEqual(
      expect.arrayContaining([
        'Routine disabled · Morning briefing',
        'Routine changed · Morning briefing',
        'Routine created · Evening check',
      ]),
    )
    expect(events.every((event) => !/token|password|secret/i.test(event.event.rawText))).toBe(true)

    const deleted = diffRoutineEvents(next, [], at(12, 1), 'd')
    expect(deleted.map((event) => event.event.label)).toEqual(
      expect.arrayContaining([
        'Routine deleted · Morning briefing',
        'Routine deleted · Evening check',
      ]),
    )
  })
})
