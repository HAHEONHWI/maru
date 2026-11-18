import { describe, expect, it } from 'vitest'
import type { Message, Routine } from '../../shared/assistant'
import {
  isSchedulerUserTurn,
  isSilentBriefingOutput,
  readCronTag,
  routineNameForWake,
  routineRuns,
} from './briefingFeed'
import type { TimelineEntry } from './timeline'

const at = (hour: number, minute: number) => new Date(2026, 10, 17, hour, minute).getTime()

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

const entry = (msg: Message): TimelineEntry => ({ message: msg, delivery: { state: 'delivered' } })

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

describe('isSchedulerUserTurn', () => {
  it('detects cron and heartbeat from provenance, not English prose alone', () => {
    expect(
      isSchedulerUserTurn(
        message('u1', 'user', 'Please check my calendar for today.', at(8, 0), {
          provenance: { kind: 'internal_system', sourceTool: 'cron', jobId: 'job-1' },
        }),
      ),
    ).toBe(true)
    expect(
      isSchedulerUserTurn(
        message('u2', 'user', 'Follow the heartbeat monitor scratch context.', at(8, 1), {
          provenance: { kind: 'internal_system', sourceTool: 'heartbeat' },
        }),
      ),
    ).toBe(true)
    expect(
      isSchedulerUserTurn(
        message('u3', 'user', 'This is an unattended scheduled run. Check mail.', at(8, 2)),
      ),
    ).toBe(false)
  })

  it('falls back to leading [cron:…] and known wake markers', () => {
    expect(
      isSchedulerUserTurn(
        message('u4', 'user', '[cron:job-1 Morning briefing] Check the calendar.', at(8, 3)),
      ),
    ).toBe(true)
    expect(isSchedulerUserTurn(message('u5', 'user', '[OpenClaw heartbeat poll]', at(8, 4)))).toBe(
      true,
    )
    expect(
      isSchedulerUserTurn(message('u6', 'user', 'display hidden', at(8, 5), { display: false })),
    ).toBe(true)
  })
})

describe('isSilentBriefingOutput', () => {
  it('treats empty, NO_REPLY, and HEARTBEAT_OK as quiet', () => {
    expect(isSilentBriefingOutput('')).toBe(true)
    expect(isSilentBriefingOutput('  \n')).toBe(true)
    expect(isSilentBriefingOutput('NO_REPLY')).toBe(true)
    expect(isSilentBriefingOutput('no_reply')).toBe(true)
    expect(isSilentBriefingOutput('HEARTBEAT_OK')).toBe(true)
    expect(isSilentBriefingOutput('Good morning.')).toBe(false)
  })
})

describe('routineNameForWake', () => {
  it('prefers the cron tag name, then the routine list, then the session title', () => {
    expect(
      routineNameForWake(
        message('u', 'user', '[cron:job-1 Morning briefing] …', at(8, 0)),
        routines,
        'ignored',
      ),
    ).toBe('Morning briefing')
    expect(
      routineNameForWake(
        message('u', 'user', 'wake', at(8, 0), {
          provenance: { kind: 'internal_system', sourceTool: 'cron', jobId: 'job-1' },
        }),
        routines,
        'Session',
      ),
    ).toBe('Morning briefing')
    expect(readCronTag(message('u', 'user', '[cron:abc Other job] x', at(8, 0)))).toEqual({
      jobId: 'abc',
      name: 'Other job',
    })
  })
})

describe('routineRuns', () => {
  it('hides the scheduler prompt, keeps runs with content, and drops NO_REPLY and human turns', () => {
    const runs = routineRuns({
      entries: [
        entry(
          message('cron-u', 'user', '[cron:job-1 Morning briefing] unattended run…', at(8, 15), {
            provenance: {
              kind: 'internal_system',
              sourceTool: 'cron',
              sourcePromptPrefix: '[cron:job-1 Morning briefing]',
              jobId: 'job-1',
            },
          }),
        ),
        entry(message('cron-a', 'assistant', '**Good morning.** Two meetings today.', at(8, 16))),
        entry(
          message('alert-u', 'user', '[cron:job-2 Alerts] check mail', at(9, 0), {
            provenance: { kind: 'internal_system', sourceTool: 'cron', jobId: 'missing' },
          }),
        ),
        entry(message('alert-a', 'assistant', 'NO_REPLY', at(9, 1))),
        entry(message('follow-u', 'user', 'What is the second meeting?', at(9, 5))),
        entry(message('follow-a', 'assistant', 'The 15:00 proposal review.', at(9, 6))),
      ],
      routines,
      sessionTitle: 'Morning briefing',
    })

    expect(runs).toEqual([
      {
        id: 'cron-a',
        at: at(8, 16),
        routineName: 'Morning briefing',
        output: expect.objectContaining({ text: '**Good morning.** Two meetings today.' }),
      },
    ])
  })

  it('does not turn a normal chat transcript into routine runs', () => {
    const runs = routineRuns({
      entries: [
        entry(message('u1', 'user', 'Hello', at(10, 0))),
        entry(message('a1', 'assistant', 'Hi there', at(10, 1))),
      ],
      routines: [],
      sessionTitle: null,
    })
    expect(runs).toEqual([])
  })
})
