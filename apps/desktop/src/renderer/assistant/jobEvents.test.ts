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

  it('picks roster subtitle from the top live worker', () => {
    expect(rosterJobSubtitle([running, done])).toBe('Build · tests')
  })
})
