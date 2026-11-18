import type { WorkerView } from '@chaeyn/maru-jobs'
import { describe, expect, it } from 'vitest'
import type { Message } from '../../shared/assistant'
import type { ThreadItem } from './Thread'
import {
  placeWorkerGroups,
  workerEngineLabel,
  workerGroupLabel,
  workerResultLine,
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
    expect(workerEngineLabel(worker('a', { kind: 'exec' }))).toBe('exec')
  })

  it('shows the latest output line, else progress, else status', () => {
    expect(workerResultLine(worker('a', { output: 'ready\n\necho: hi\n', progress: 'p' }))).toBe(
      'echo: hi',
    )
    expect(workerResultLine(worker('a', { progress: 'Installing deps' }))).toBe('Installing deps')
    expect(workerResultLine(worker('a', { status: 'done' }))).toBe('Done')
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
