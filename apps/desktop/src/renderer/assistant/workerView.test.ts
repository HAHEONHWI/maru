import type { WorkerView } from '@chaeyn/maru-jobs'
import { describe, expect, it } from 'vitest'
import type { Message } from '../../shared/assistant'
import type { LocatedRun, RunsListing } from '../../shared/runs'
import type { ThreadItem } from './Thread'
import type { Work } from './timeline'
import {
  isLiveWorker,
  placeWorkerStarts,
  RECENT_WORKER_MS,
  settleWorker,
  workerActivityLine,
  workerDock,
  workerEngineLabel,
  workerSections,
} from './workerView'

const worker = (id: string, fields: Partial<WorkerView> = {}): WorkerView => ({
  version: 1,
  id,
  title: id,
  kind: 'local-agent',
  where: { kind: 'gateway', label: 'gateway host' },
  status: 'running',
  startedAt: '2026-11-17T10:00:00.000Z',
  updatedAt: '2026-11-17T10:00:00.000Z',
  source: 'record',
  stale: false,
  capabilities: [],
  ...fields,
})

const bubble = (id: string, role: Message['role'], at: string): ThreadItem => ({
  kind: 'bubble',
  key: id,
  delivery: { state: 'delivered' },
  message: {
    id,
    role,
    text: id,
    timestamp: Date.parse(at),
    attachments: [],
    error: false,
    tool: null,
  },
})

describe('workerDock', () => {
  const now = Date.parse('2026-11-17T12:00:00.000Z')
  const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString()
  const ids = (list: readonly WorkerView[]) => list.map((w) => w.id)

  it('lists running Workers newest first, then unseen recent finishes, routines left out', () => {
    const dock = workerDock(
      [
        worker('older', { startedAt: at(20) }),
        worker('newer', { status: 'waiting', startedAt: at(5) }),
        worker('done', { status: 'done', updatedAt: at(2) }),
        worker('failed', { status: 'failed', updatedAt: at(1) }),
        worker('routine', { kind: 'cron', startedAt: at(1) }),
      ],
      now,
      0,
    )
    expect(dock.kind).toBe('live')
    if (dock.kind !== 'live') return
    expect(ids(dock.running)).toEqual(['newer', 'older'])
    expect(ids(dock.finished)).toEqual(['failed', 'done'])
  })

  it('folds to a finished summary once nothing runs, until the owner has seen it', () => {
    const finished = [
      worker('a', { status: 'done', updatedAt: at(3) }),
      worker('b', { status: 'cancelled', updatedAt: at(1) }),
    ]
    const dock = workerDock(finished, now, 0)
    expect(dock.kind).toBe('finished')
    if (dock.kind === 'finished') expect(ids(dock.finished)).toEqual(['b', 'a'])

    expect(workerDock(finished, now, now - 2 * 60_000)).toMatchObject({
      kind: 'finished',
      finished: [{ id: 'b' }],
    })
    expect(workerDock(finished, now, now)).toEqual({ kind: 'hidden' })
  })

  it('is hidden when no Worker ran recently, and keeps seen finishes out of the live list', () => {
    const old = worker('old', {
      status: 'done',
      updatedAt: new Date(now - RECENT_WORKER_MS - 1).toISOString(),
    })
    expect(workerDock([old], now, 0)).toEqual({ kind: 'hidden' })
    expect(workerDock([], now, 0)).toEqual({ kind: 'hidden' })

    const seen = worker('seen', { status: 'done', updatedAt: at(4) })
    expect(workerDock([seen, worker('live')], now, now - 60_000)).toMatchObject({
      kind: 'live',
      running: [{ id: 'live' }],
      finished: [],
    })
  })
})

describe('Worker row text', () => {
  it('names the engine and model, or the kind when the record names no engine', () => {
    expect(workerEngineLabel(worker('a', { engine: 'claude' }), 'Opus 5.5')).toBe(
      'Claude Code · Opus 5.5',
    )
    expect(
      workerEngineLabel(
        worker('a', {
          kind: 'cloud-agent',
          control: { kind: 'provider', provider: 'cursor-cloud', remoteId: 'bc-1' },
        }),
      ),
    ).toBe('Cursor Cloud')
    expect(workerEngineLabel(worker('a', { kind: 'ci' }))).toBe('CI')
  })
})

describe('workerActivityLine', () => {
  const steps = (...titles: [string, string][]) =>
    titles.map(([tool, title]) => ({ kind: 'tool' as const, tool, title }))

  it("words a live Worker's latest step as an action", () => {
    const line = (tool: string, title: string) =>
      workerActivityLine(worker('a', { transcript: steps([tool, title]), progress: 'p' }))
    expect(line('Edit', 'Edit launch.mjs')).toBe('Editing launch.mjs')
    expect(line('Bash', 'Bash npm run check')).toBe('Running npm run check')
    expect(line('Bash', 'Bash Run the unit tests')).toBe('Run the unit tests')
    expect(line('mcp__brain__search', 'mcp__brain__search notes')).toBe('mcp__brain__search notes')
  })

  it('prefers progress over the last step once the Worker is finished', () => {
    const transcript = steps(['Edit', 'Edit launch.mjs'])
    expect(workerActivityLine(worker('a', { status: 'done', transcript }))).toBe('Edit launch.mjs')
    expect(
      workerActivityLine(worker('a', { status: 'done', transcript, progress: 'Opened PR' })),
    ).toBe('Opened PR')
  })

  it('falls back to the last output line that has real words in it', () => {
    expect(workerActivityLine(worker('a', { output: 'ready\n\necho: hi\n' }))).toBe('echo: hi')
    expect(workerActivityLine(worker('a', { output: 'all 12 tests pass\n⠋\n4\n*\n' }))).toBe(
      'all 12 tests pass',
    )
    expect(workerActivityLine(worker('a', { output: '✻ Compiling the bundle' }))).toBe(
      'Compiling the bundle',
    )
  })

  it('is empty when only spinner glyphs and TUI chrome remain', () => {
    const junk = ['*', '4', '⠙ ⠹', '✦ ✻ ✶ ✢ ·', '╭────╮', '│ > │', '  esc to interrupt  ', '']
    expect(workerActivityLine(worker('a', { output: junk.join('\n') }))).toBeNull()
    expect(workerActivityLine(worker('a', { status: 'done' }))).toBeNull()
  })
})

describe('settleWorker', () => {
  const attached = worker('fix', { attach: { kind: 'tmux', target: 'maru-jobs:fix' } })
  const run = (id: string, live: boolean) => ({ id, live }) as unknown as LocatedRun
  const listing = (...runs: LocatedRun[]): RunsListing => ({ locations: [], terminals: [], runs })

  it('finishes a running Worker whose Maru run has no tmux window left', () => {
    const settled = settleWorker(attached, listing(run('fix', false)))
    expect(settled.status).toBe('done')
    expect(isLiveWorker(settled)).toBe(false)
  })

  it('trusts the record while the run is live, unknown, or the Worker has no terminal', () => {
    expect(settleWorker(attached, listing(run('fix', false), run('fix', true)))).toBe(attached)
    expect(settleWorker(attached, listing(run('other', false)))).toBe(attached)
    expect(settleWorker(attached, null)).toBe(attached)
    const plain = worker('fix')
    expect(settleWorker(plain, listing(run('fix', false)))).toBe(plain)
    const failed = { ...attached, status: 'failed' as const }
    expect(settleWorker(failed, listing(run('fix', false)))).toBe(failed)
  })
})

describe('placeWorkerStarts', () => {
  const work = (key: string, at: string, steps: string[] = []): ThreadItem => {
    const startedAt = Date.parse(at)
    const trace: Work = {
      state: 'done',
      startedAt,
      endedAt: startedAt + 60_000,
      steps: steps.map((id, index) => ({
        id,
        tool: 'exec',
        title: id,
        status: 'done',
        startedAt: startedAt + index * 1_000,
        endedAt: startedAt + index * 1_000,
        input: null,
        output: null,
      })),
      subagents: [],
    }
    return { kind: 'work', key, work: trace }
  }
  const items: ThreadItem[] = [
    bubble('ask-1', 'user', '2026-11-17T10:00:00.000Z'),
    work('work-1', '2026-11-17T10:00:01.000Z', ['launch', 'check']),
    bubble('reply-1', 'assistant', '2026-11-17T10:00:30.000Z'),
    { kind: 'day-stamp', key: 'stamp', label: 'Today 11:00 AM' },
    bubble('ask-2', 'user', '2026-11-17T11:00:00.000Z'),
    bubble('reply-2', 'assistant', '2026-11-17T11:00:30.000Z'),
  ]
  const steps = (placed: ThreadItem[]) =>
    placed.flatMap((item) =>
      item.kind === 'work'
        ? [`${item.key}: ${item.work.steps.map((s) => s.title).join(', ')}`]
        : [],
    )

  it('adds a Started Worker step to the trace of the turn that started it, in time order', () => {
    const placed = placeWorkerStarts(items, [
      worker('first', { title: 'Fix login test', startedAt: '2026-11-17T10:00:01.500Z' }),
    ])
    expect(placed.map((item) => item.key)).toEqual(items.map((item) => item.key))
    expect(steps(placed)).toEqual(['work-1: launch, Started Worker: Fix login test, check'])
  })

  it('adds no rows and leaves turns without a trace, routines, and subagents alone', () => {
    const placed = placeWorkerStarts(items, [
      worker('later', { startedAt: '2026-11-17T11:00:10.000Z' }),
      worker('routine', { kind: 'cron', startedAt: '2026-11-17T10:00:05.000Z' }),
      worker('sub', { kind: 'subagent', startedAt: '2026-11-17T10:00:05.000Z' }),
    ])
    expect(placed).toHaveLength(items.length)
    expect(steps(placed)).toEqual(['work-1: launch, check'])
  })
})

describe('workerSections', () => {
  const now = Date.parse('2026-11-20T12:00:00.000Z')
  const at = (hoursAgo: number) => new Date(now - hoursAgo * 3_600_000).toISOString()

  it('puts live Workers on top and finished ones below, newest first', () => {
    const sections = workerSections(
      [
        worker('old-run', { updatedAt: at(5) }),
        worker('done', { status: 'done', updatedAt: at(2) }),
        worker('needs-input', { status: 'waiting', updatedAt: at(1) }),
        worker('failed', { status: 'failed', updatedAt: at(1) }),
        worker('stopped', { status: 'cancelled', updatedAt: at(3) }),
        worker('stale', { stale: true, updatedAt: at(4) }),
      ],
      now,
    )
    expect(sections.running.map((w) => w.id)).toEqual(['needs-input', 'old-run'])
    expect(sections.finished.map((w) => w.id)).toEqual(['failed', 'done', 'stopped', 'stale'])
  })

  it('drops finished Workers last updated more than three days ago, never live ones', () => {
    const sections = workerSections(
      [
        worker('just-in', { status: 'done', updatedAt: at(72) }),
        worker('too-old', { status: 'failed', updatedAt: at(72.1) }),
        worker('long-runner', { updatedAt: at(24 * 10) }),
      ],
      now,
    )
    expect(sections.finished.map((w) => w.id)).toEqual(['just-in'])
    expect(sections.running.map((w) => w.id)).toEqual(['long-runner'])
  })
})
