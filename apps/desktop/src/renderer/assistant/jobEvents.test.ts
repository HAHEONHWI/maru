import { describe, expect, it } from 'vitest'
import type { JobView } from '@chaeyn/maru-jobs'
import { jobFinishedEvents, liveJobCards, resetJobEventMemory } from './jobEvents'
import { rosterJobSubtitle } from './jobRoster'

const running: JobView = {
  version: 1,
  id: 'a',
  title: 'Build',
  kind: 'ci',
  where: { kind: 'cloud', label: 'github' },
  status: 'running',
  startedAt: '2026-11-17T10:00:00.000Z',
  updatedAt: '2026-11-17T10:01:00.000Z',
  progress: 'tests',
  source: 'record',
  stale: false,
  capabilities: [],
}

const done: JobView = {
  ...running,
  id: 'b',
  status: 'done',
  updatedAt: '2026-11-17T10:02:00.000Z',
}

const heartbeat: JobView = {
  ...running,
  id: 'cron:heartbeat:run-1',
  title: 'heartbeat-test',
  kind: 'cron',
  where: { kind: 'gateway', label: 'gateway host' },
  source: 'cron',
}

describe('jobEvents', () => {
  it('keeps only live cards and emits finished events once', () => {
    resetJobEventMemory()
    expect(liveJobCards([running, done]).map((job) => job.id)).toEqual(['a'])
    const first = jobFinishedEvents(
      'chief',
      [running, done],
      Date.parse('2026-11-17T10:03:00.000Z'),
    )
    expect(first).toHaveLength(1)
    expect(first[0]?.event.label).toContain('Worker finished')
    expect(jobFinishedEvents('chief', [running, done])).toHaveLength(0)
  })

  it('emits no timeline event when a routine run ends', () => {
    resetJobEventMemory()
    const ended = [
      { ...heartbeat, id: 'cron:heartbeat:run-1', status: 'cancelled' as const },
      { ...heartbeat, id: 'cron:heartbeat:run-2', status: 'done' as const },
      { ...heartbeat, id: 'cron:heartbeat:run-3', status: 'failed' as const },
    ]
    expect(jobFinishedEvents('chief', ended)).toEqual([])
  })

  it('still emits cancelled and failed events for normal workers', () => {
    resetJobEventMemory()
    const labels = jobFinishedEvents('chief', [
      { ...running, id: 'c', status: 'cancelled' },
      { ...running, id: 'd', status: 'failed' },
    ]).map((event) => event.event.label)
    expect(labels).toEqual(['Worker cancelled · Build', 'Worker failed · Build'])
  })

  it('keeps running routine runs out of live cards and the roster subtitle', () => {
    expect(liveJobCards([heartbeat, running]).map((job) => job.id)).toEqual(['a'])
    expect(rosterJobSubtitle([heartbeat])).toBeNull()
  })

  it('picks roster subtitle from the top live worker', () => {
    expect(rosterJobSubtitle([running, done])).toBe('Build · tests')
  })
})
