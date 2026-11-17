import { describe, expect, it } from 'vitest'
import type { Agent, Run, Session } from '../../shared/assistant'
import { LOCAL_LOCATION, sessionKey, type LocatedRun, type RunId } from '../../shared/runs'
import {
  backgroundActivityItems,
  botIdFromOwnerSession,
  buildActivityItems,
  chatActivityItems,
  filterActivityItems,
  sortActivityItems,
} from './activityList'

const agents: Agent[] = [
  {
    id: 'research',
    name: 'Research',
    emoji: null,
    title: null,
    isDefault: true,
    status: 'idle',
    unread: 0,
    activity: null,
  },
  {
    id: 'ops',
    name: 'Ops',
    emoji: null,
    title: null,
    isDefault: false,
    status: 'working',
    unread: 0,
    activity: null,
  },
]

const sessions = new Map<string, Session>([
  [
    'agent:research:main',
    {
      key: 'agent:research:main',
      agentId: 'research',
      title: 'Scan papers',
      preview: '',
      updatedAt: 1,
      unread: false,
      running: true,
      briefing: false,
    },
  ],
])

function chatRun(partial: Partial<Run> & Pick<Run, 'runId' | 'state' | 'startedAt'>): Run {
  return {
    sessionKey: 'agent:research:main',
    agentId: 'research',
    endedAt: null,
    progress: null,
    draft: '',
    error: null,
    steps: [],
    ...partial,
  }
}

function bgRun(
  id: string,
  state: LocatedRun['state'],
  startedAt: number,
  ownerSession: string | null = 'agent:ops:main',
): LocatedRun {
  return {
    id: id as RunId,
    key: sessionKey({ kind: 'run', location: LOCAL_LOCATION, id: id as RunId }),
    location: LOCAL_LOCATION,
    name: id,
    state,
    startedAt,
    endedAt: state === 'running' ? null : startedAt + 1_000,
    lastActivityAt: startedAt + 500,
    lastLine: state === 'running' ? 'working…' : null,
    resultFirstLine: state === 'running' ? null : 'done',
    reported: false,
    live: state === 'running',
    engine: 'claude-code',
    ownerSession,
    notifyComplete: true,
  }
}

describe('botIdFromOwnerSession', () => {
  it('reads the agent id from an owner session key', () => {
    expect(botIdFromOwnerSession('agent:ops:main')).toBe('ops')
    expect(botIdFromOwnerSession('agent:brief:cron:morning')).toBe('brief')
    expect(botIdFromOwnerSession(null)).toBeNull()
    expect(botIdFromOwnerSession('not-a-key')).toBeNull()
  })
})

describe('buildActivityItems', () => {
  it('merges chat and background runs, running first, then newest', () => {
    const items = buildActivityItems({
      chatRuns: [
        chatRun({ runId: 'c1', state: 'done', startedAt: 100, endedAt: 200 }),
        chatRun({ runId: 'c2', state: 'running', startedAt: 50, progress: 'Reading…' }),
      ],
      backgroundRuns: [bgRun('train', 'succeeded', 150), bgRun('eval', 'running', 80)],
      sessions,
      agents,
      locationLabel: () => 'This Mac',
      filter: 'all',
      limit: 6,
    })
    expect(items.map((item) => item.id)).toEqual([
      'background:run/local/eval',
      'chat:c2',
      'background:run/local/train',
      'chat:c1',
    ])
    expect(items[0]).toMatchObject({ kind: 'background', botName: 'Ops', running: true })
    expect(items[1]).toMatchObject({ kind: 'chat', botName: 'Research', title: 'Scan papers' })
  })

  it('filters to background rows and respects the limit', () => {
    const merged = sortActivityItems([
      ...chatActivityItems(
        [chatRun({ runId: 'c1', state: 'running', startedAt: 1 })],
        sessions,
        agents,
      ),
      ...backgroundActivityItems(
        [bgRun('a', 'running', 2), bgRun('b', 'succeeded', 3)],
        () => 'This Mac',
        agents,
      ),
    ])
    expect(filterActivityItems(merged, 'background')).toHaveLength(2)
    expect(
      buildActivityItems({
        chatRuns: [chatRun({ runId: 'c1', state: 'running', startedAt: 1 })],
        backgroundRuns: [bgRun('a', 'running', 2), bgRun('b', 'succeeded', 3)],
        sessions,
        agents,
        locationLabel: () => 'This Mac',
        filter: 'background',
        limit: 1,
      }),
    ).toHaveLength(1)
  })
})
