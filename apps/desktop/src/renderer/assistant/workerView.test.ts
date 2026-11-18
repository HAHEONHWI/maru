import type { WorkerView } from '@chaeyn/maru-jobs'
import { describe, expect, it } from 'vitest'
import type { Message } from '../../shared/assistant'
import type { LocatedRun, RunsListing } from '../../shared/runs'
import type { ThreadItem } from './Thread'
import {
  isLiveWorker,
  placeWorkerGroups,
  settleWorker,
  workerActivityLine,
  workerEngineLabel,
  workerGroupLabel,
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

describe('workerGroupLabel', () => {
  it('says Running while any Worker is live and Ran once all are done', () => {
    const done = worker('a', { status: 'done' })
    expect(workerGroupLabel([worker('a'), worker('b')])).toBe('Running 2 Workers')
    expect(workerGroupLabel([worker('a'), done])).toBe('Running 1 of 2 Workers')
    expect(workerGroupLabel([done, worker('b', { status: 'failed' })])).toBe('Ran 2 Workers')
    expect(workerGroupLabel([done])).toBe('Ran 1 Worker')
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
    expect(workerGroupLabel([settled])).toBe('Ran 1 Worker')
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

describe('placeWorkerGroups', () => {
  const items: ThreadItem[] = [
    bubble('ask-1', 'user', '2026-11-17T10:00:00.000Z'),
    bubble('reply-1', 'assistant', '2026-11-17T10:00:30.000Z'),
    { kind: 'day-stamp', key: 'stamp', label: 'Today 11:00 AM' },
    bubble('ask-2', 'user', '2026-11-17T11:00:00.000Z'),
    bubble('reply-2', 'assistant', '2026-11-17T11:00:30.000Z'),
  ]

  it("puts each Worker under the bot's reply in the turn that started it", () => {
    const placed = placeWorkerGroups(
      items,
      [
        worker('first', { startedAt: '2026-11-17T10:00:10.000Z' }),
        worker('second', { startedAt: '2026-11-17T11:00:10.000Z' }),
        worker('routine', { kind: 'cron', startedAt: '2026-11-17T11:00:20.000Z' }),
      ],
      'chief',
    )
    expect(
      placed.map((item) =>
        item.kind === 'worker-group' ? item.workers.map((w) => w.id).join('+') : item.key,
      ),
    ).toEqual(['ask-1', 'reply-1', 'first', 'stamp', 'ask-2', 'reply-2', 'second'])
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
