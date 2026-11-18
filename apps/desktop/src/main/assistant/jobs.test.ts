import { describe, expect, it } from 'vitest'
import type { WorkerView } from '@chaeyn/maru-jobs'
import {
  clearDismissedWorkers,
  dismissWorkerLocally,
  enqueueWorkerControl,
  loadAgentWorkers,
  type WorkersGateway,
} from './jobs'

function gateway(handlers: Record<string, (params: unknown) => unknown>): WorkersGateway {
  return {
    request: async (method, params) => {
      const handler = handlers[method]
      if (!handler) throw new Error(`unknown method ${method}`)
      return handler(params)
    },
  }
}

describe('loadAgentWorkers', () => {
  it("lists delegated work as Workers and never the bot's own exec processes", async () => {
    clearDismissedWorkers()
    const records: Record<string, unknown> = {
      'work/jobs/cloud-1.json': {
        version: 1,
        id: 'cloud-1',
        title: 'Cloud agent',
        kind: 'cloud-agent',
        where: { kind: 'cloud', label: 'cursor-cloud' },
        status: 'running',
        startedAt: '2026-11-17T10:00:00.000Z',
        updatedAt: '2026-11-17T10:04:00.000Z',
        agentId: 'chief',
        parentSessionKey: 'agent:chief:main',
      },
      'work/jobs/local-1.json': {
        version: 1,
        id: 'local-1',
        title: 'Fix the flaky test',
        kind: 'local-agent',
        engine: 'claude',
        where: { kind: 'gateway', label: 'gateway host' },
        status: 'running',
        startedAt: '2026-11-17T10:00:30.000Z',
        updatedAt: '2026-11-17T10:03:00.000Z',
        agentId: 'chief',
        parentSessionKey: 'agent:chief:main',
        attach: { kind: 'tmux', target: 'maru-jobs:local-1' },
      },
    }
    const snap = await loadAgentWorkers(
      gateway({
        'agents.workspace.list': () => ({
          agentId: 'chief',
          path: 'work/jobs',
          entries: Object.keys(records).map((path) => ({
            path,
            name: path.slice('work/jobs/'.length),
            kind: 'file',
          })),
          totalEntries: 2,
          offset: 0,
        }),
        'agents.workspace.get': (params) => {
          const path = (params as { path: string }).path
          return {
            agentId: 'chief',
            file: {
              path,
              name: path.slice('work/jobs/'.length),
              size: 10,
              updatedAtMs: 1,
              mimeType: 'application/json',
              encoding: 'utf8',
              content: `${JSON.stringify(records[path])}\n`,
            },
          }
        },
        'sessions.processes.list': () => ({
          sessionId: 's1',
          truncated: false,
          processes: [
            {
              processId: 'p1',
              instanceId: 'i1',
              name: 'sleep 25; tail -n 5 install.log',
              status: 'running',
              startedAt: '2026-11-17T10:01:00.000Z',
              tail: 'ok',
              truncated: false,
              canStop: true,
            },
          ],
        }),
        'cron.runs': () => ({
          runs: [
            {
              runId: 'r1',
              jobId: 'brief',
              name: 'Morning brief',
              status: 'ok',
              startedAt: '2026-11-17T09:00:00.000Z',
              agentId: 'chief',
            },
            {
              runId: 'r2',
              jobId: 'heartbeat',
              name: 'heartbeat-other',
              status: 'skipped',
              startedAt: '2026-11-17T09:30:00.000Z',
              sessionKey: 'agent:other:cron:heartbeat',
            },
            {
              runId: 'r3',
              jobId: 'unattributed',
              name: 'No owner',
              status: 'ok',
              startedAt: '2026-11-17T09:40:00.000Z',
            },
          ],
        }),
      }),
      { agentId: 'chief', sessionKey: 'agent:chief:main' },
      {
        subagents: [
          {
            sessionKey: 'agent:chief:subagent:1',
            label: 'Research',
            status: 'running',
            startedAt: '2026-11-17T10:02:00.000Z',
            parentSessionKey: 'agent:chief:main',
            agentId: 'chief',
          },
        ],
      },
      Date.parse('2026-11-17T10:05:00.000Z'),
    )

    expect(snap.workers.map((worker) => [worker.id, worker.source])).toEqual([
      ['cloud-1', 'record'],
      ['local-1', 'record'],
      ['subagent:agent:chief:subagent:1', 'subagent'],
      ['cron:brief:r1', 'cron'],
    ])

    expect(snap.workers.find((w) => w.id.startsWith('subagent:'))?.capabilities).toEqual(
      expect.arrayContaining(['steer', 'stop']),
    )
    expect(snap.gaps).toEqual([])
  })

  it('records workspace gaps and still returns native jobs', async () => {
    clearDismissedWorkers()
    const snap = await loadAgentWorkers(
      gateway({
        'agents.workspace.list': () => {
          throw new Error('unknown method agents.workspace.list')
        },
        'agents.files.list': () => ({ agentId: 'chief', workspace: '/ws', files: [] }),
        'cron.runs': () => ({ runs: [] }),
      }),
      { agentId: 'chief' },
      {},
      Date.parse('2026-11-17T10:05:00.000Z'),
    )
    expect(snap.workers).toEqual([])
    expect(snap.gaps).toContain('workspace-list')
  })

  it('hides dismissed jobs', async () => {
    clearDismissedWorkers()
    dismissWorkerLocally('chief', 'subagent:agent:chief:subagent:1')
    const snap = await loadAgentWorkers(
      gateway({
        'agents.workspace.list': () => ({
          agentId: 'chief',
          path: 'work/jobs',
          entries: [],
          totalEntries: 0,
          offset: 0,
        }),
        'cron.runs': () => ({ runs: [] }),
      }),
      { agentId: 'chief' },
      {
        subagents: [
          {
            sessionKey: 'agent:chief:subagent:1',
            label: 'Research',
            status: 'running',
            startedAt: '2026-11-17T10:02:00.000Z',
            parentSessionKey: 'agent:chief:main',
            agentId: 'chief',
          },
        ],
      },
      Date.parse('2026-11-17T10:05:00.000Z'),
    )
    expect(snap.workers).toEqual([])
  })
})

describe('enqueueWorkerControl', () => {
  const base: WorkerView = {
    version: 1,
    id: 'w1',
    title: 'Worker',
    kind: 'local-agent',
    where: { kind: 'gateway', label: 'gateway host' },
    status: 'running',
    startedAt: '2026-11-17T10:00:00.000Z',
    updatedAt: '2026-11-17T10:04:00.000Z',
    parentSessionKey: 'agent:chief:group-ops',
    source: 'record',
    stale: false,
    capabilities: ['steer', 'stop', 'release'],
    control: { kind: 'file', path: 'work/jobs/w1.control.json' },
  }

  function inboxGateway(initial: string) {
    let content = initial
    const calls: { method: string; params: Record<string, unknown> }[] = []
    let conflicts = 1
    const hash = () => `h${content.length}`.padEnd(64, '0')
    const api = gateway({
      'sessions.files.get': (params) => {
        calls.push({ method: 'sessions.files.get', params: params as Record<string, unknown> })
        return { file: { content, hash: hash() } }
      },
      'sessions.files.set': (params) => {
        const input = params as Record<string, unknown>
        calls.push({ method: 'sessions.files.set', params: input })
        // The launcher wrote between Desktop's read and write once.
        if (conflicts-- > 0) {
          content = `${content} `
          throw Object.assign(new Error('session file changed since it was read'), {
            details: { type: 'session_file_conflict' },
          })
        }
        if (input.expectedHash !== hash()) throw new Error('bad hash')
        content = String(input.content)
        return { file: {} }
      },
    })
    return { api, calls, read: () => content }
  }

  it('appends to the inbox through sessions.files with a compare-and-swap retry', async () => {
    const inbox = inboxGateway('{"version":1,"workerId":"w1","pending":[],"processed":[]}')
    const result = await enqueueWorkerControl(inbox.api, {
      agentId: 'chief',
      worker: base,
      action: 'steer',
      text: ' focus on tests ',
    })
    expect(result).toEqual({ ok: true })
    const written = JSON.parse(inbox.read()) as { pending: { action: string; text: string }[] }
    expect(written.pending).toEqual([
      expect.objectContaining({ action: 'steer', text: 'focus on tests' }),
    ])
    expect(inbox.calls.filter((c) => c.method === 'sessions.files.set')).toHaveLength(2)
    // The session that started the Worker is tried first.
    expect(inbox.calls[0]?.params).toMatchObject({
      sessionKey: 'agent:chief:group-ops',
      agentId: 'chief',
      path: 'work/jobs/w1.control.json',
    })
  })

  it('names the missing inbox when no Gateway path can write it', async () => {
    const result = await enqueueWorkerControl(
      gateway({
        'sessions.files.get': () => {
          throw new Error('session file not found')
        },
        'agents.workspace.get': () => {
          throw new Error('not found')
        },
        'agents.files.set': () => {
          throw new Error('unsupported file "work/jobs/w1.control.json"')
        },
      }),
      { agentId: 'chief', worker: base, action: 'stop' },
    )
    expect(result).toMatchObject({ ok: false, gap: 'control-write' })
    expect(result.ok ? '' : result.error).toContain('work/jobs/w1.control.json')
  })

  it('routes provider controls through the same inbox file', async () => {
    const inbox = inboxGateway('{"version":1,"workerId":"w1","pending":[],"processed":[]}')
    const result = await enqueueWorkerControl(inbox.api, {
      agentId: 'chief',
      worker: {
        ...base,
        kind: 'ci',
        capabilities: ['rerun', 'stop'],
        control: { kind: 'provider', provider: 'github', remoteId: '42' },
      },
      action: 'rerun',
    })
    expect(result).toEqual({ ok: true })
    expect(JSON.parse(inbox.read()).pending[0].action).toBe('rerun')
  })

  it('steers a subagent with sessions.send and stops it with sessions.abort', async () => {
    const calls: [string, unknown][] = []
    const api = gateway({
      'sessions.send': (params) => calls.push(['sessions.send', params]),
      'sessions.abort': (params) => calls.push(['sessions.abort', params]),
    })
    const subagent: WorkerView = {
      ...base,
      kind: 'subagent',
      capabilities: ['steer', 'stop'],
      control: { kind: 'session', sessionKey: 'agent:chief:subagent:abc' },
    }
    await enqueueWorkerControl(api, {
      agentId: 'chief',
      worker: subagent,
      action: 'steer',
      text: 'hi',
    })
    await enqueueWorkerControl(api, { agentId: 'chief', worker: subagent, action: 'stop' })
    expect(calls).toEqual([
      [
        'sessions.send',
        expect.objectContaining({
          key: 'agent:chief:subagent:abc',
          message: 'hi',
          agentId: 'chief',
        }),
      ],
      ['sessions.abort', { key: 'agent:chief:subagent:abc', agentId: 'chief', clearQueued: true }],
    ])
  })

  it('falls back to chat.abort on a Gateway without sessions.abort', async () => {
    const calls: string[] = []
    const result = await enqueueWorkerControl(
      gateway({ 'chat.abort': () => calls.push('chat.abort') }),
      {
        agentId: 'chief',
        worker: {
          ...base,
          kind: 'subagent',
          capabilities: ['stop'],
          control: { kind: 'session', sessionKey: 'agent:chief:subagent:abc' },
        },
        action: 'stop',
      },
    )
    expect(result).toEqual({ ok: true })
    expect(calls).toEqual(['chat.abort'])
  })
})

describe('loadAgentWorkers record cache', () => {
  const record = (id: string, status: string) =>
    JSON.stringify({
      version: 1,
      id,
      title: `Job ${id}`,
      kind: 'cloud-agent',
      where: { kind: 'cloud', label: 'cursor-cloud' },
      status,
      startedAt: '2026-11-17T10:00:00.000Z',
      updatedAt: '2026-11-17T10:04:00.000Z',
      agentId: 'chief',
      parentSessionKey: 'agent:chief:main',
    })

  function workspace(withStamps: boolean) {
    const files = new Map<string, { content: string; updatedAtMs: number }>()
    const calls: string[] = []
    const stamp = (file: { content: string; updatedAtMs: number }) =>
      withStamps ? { size: file.content.length, updatedAtMs: file.updatedAtMs } : {}
    const api = gateway({
      'agents.workspace.list': () => {
        calls.push('list')
        return {
          agentId: 'chief',
          path: 'work/jobs',
          entries: [...files].map(([name, file]) => ({
            path: `work/jobs/${name}`,
            name,
            kind: 'file',
            ...stamp(file),
          })),
          totalEntries: files.size,
          offset: 0,
        }
      },
      'agents.workspace.get': (params) => {
        const name = (params as { path: string }).path.slice('work/jobs/'.length)
        calls.push(`get ${name}`)
        const file = files.get(name)
        if (!file) throw new Error('not found')
        return { agentId: 'chief', file: { content: file.content, ...stamp(file) } }
      },
      'cron.runs': () => ({ runs: [] }),
    })
    const load = async () => {
      calls.length = 0
      const snap = await loadAgentWorkers(
        api,
        { agentId: 'chief' },
        {},
        Date.parse('2026-11-17T10:05:00.000Z'),
      )
      return { statuses: snap.workers.map((worker) => worker.status), calls: [...calls] }
    }
    return { files, load }
  }

  it('reads a record again only when its size or modified time changed', async () => {
    clearDismissedWorkers()
    const { files, load } = workspace(true)
    files.set('a.json', { content: record('a', 'running'), updatedAtMs: 1000 })
    files.set('b.json', { content: record('b', 'running'), updatedAtMs: 1000 })

    expect((await load()).calls).toEqual(['list', 'get a.json', 'get b.json'])
    const idle = await load()
    expect(idle.calls).toEqual(['list'])
    expect(idle.statuses).toEqual(['running', 'running'])

    files.set('b.json', { content: record('b', 'done'), updatedAtMs: 2000 })
    const changed = await load()
    expect(changed.calls).toEqual(['list', 'get b.json'])
    expect(changed.statuses.toSorted()).toEqual(['done', 'running'])

    files.delete('a.json')
    files.set('c.json', { content: record('c', 'running'), updatedAtMs: 3000 })
    const replaced = await load()
    expect(replaced.calls).toEqual(['list', 'get c.json'])
    expect(replaced.statuses.toSorted()).toEqual(['done', 'running'])

    // A file that comes back is read again even with its old stamp.
    files.set('a.json', { content: record('a', 'failed'), updatedAtMs: 1000 })
    expect((await load()).calls).toContain('get a.json')
  })

  it('reads every record on every load when the Gateway reports no stamps', async () => {
    clearDismissedWorkers()
    const { files, load } = workspace(false)
    files.set('a.json', { content: record('a', 'running'), updatedAtMs: 1000 })
    expect((await load()).calls).toEqual(['list', 'get a.json'])
    expect((await load()).calls).toEqual(['list', 'get a.json'])
  })

  it('does not share records between Gateway connections', async () => {
    clearDismissedWorkers()
    const first = workspace(true)
    const second = workspace(true)
    first.files.set('a.json', { content: record('a', 'running'), updatedAtMs: 1000 })
    second.files.set('a.json', { content: record('a', 'done'), updatedAtMs: 1000 })
    await first.load()
    const other = await second.load()
    expect(other.calls).toEqual(['list', 'get a.json'])
    expect(other.statuses).toEqual(['done'])
  })
})
