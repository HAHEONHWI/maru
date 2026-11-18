import { describe, expect, it } from 'vitest'
import { clearDismissedJobs, dismissJobLocally, loadAgentJobs, type JobsGateway } from './jobs'

function gateway(handlers: Record<string, (params: unknown) => unknown>): JobsGateway {
  return {
    request: async (method, params) => {
      const handler = handlers[method]
      if (!handler) throw new Error(`unknown method ${method}`)
      return handler(params)
    },
  }
}

describe('loadAgentJobs', () => {
  it('merges workspace job records with process and cron natives', async () => {
    clearDismissedJobs()
    const record = {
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
    }
    const snap = await loadAgentJobs(
      gateway({
        'agents.workspace.list': () => ({
          agentId: 'chief',
          path: 'work/jobs',
          entries: [{ path: 'work/jobs/cloud-1.json', name: 'cloud-1.json', kind: 'file' }],
          totalEntries: 1,
          offset: 0,
        }),
        'agents.workspace.get': () => ({
          agentId: 'chief',
          file: {
            path: 'work/jobs/cloud-1.json',
            name: 'cloud-1.json',
            size: 10,
            updatedAtMs: 1,
            mimeType: 'application/json',
            encoding: 'utf8',
            content: `${JSON.stringify(record)}\n`,
          },
        }),
        'sessions.processes.list': () => ({
          sessionId: 's1',
          truncated: false,
          processes: [
            {
              processId: 'p1',
              instanceId: 'i1',
              name: 'npm test',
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
      ['subagent:agent:chief:subagent:1', 'subagent'],
      ['process:p1', 'process'],
      ['cron:brief:r1', 'cron'],
    ])
    expect(snap.jobs).toEqual(snap.workers)
    expect(snap.workers.find((w) => w.id.startsWith('subagent:'))?.capabilities).toEqual(
      expect.arrayContaining(['steer', 'stop']),
    )
    expect(snap.gaps).toEqual([])
  })

  it('records workspace gaps and still returns native jobs', async () => {
    clearDismissedJobs()
    const snap = await loadAgentJobs(
      gateway({
        'agents.workspace.list': () => {
          throw new Error('unknown method agents.workspace.list')
        },
        'agents.files.list': () => ({ agentId: 'chief', workspace: '/ws', files: [] }),
        'sessions.processes.list': () => ({
          sessionId: 's1',
          truncated: false,
          processes: [],
        }),
        'cron.runs': () => ({ runs: [] }),
      }),
      { agentId: 'chief' },
      {},
      Date.parse('2026-11-17T10:05:00.000Z'),
    )
    expect(snap.jobs).toEqual([])
    expect(snap.gaps).toContain('workspace-list')
  })

  it('hides dismissed jobs', async () => {
    clearDismissedJobs()
    dismissJobLocally('chief', 'process:p1')
    const snap = await loadAgentJobs(
      gateway({
        'agents.workspace.list': () => ({
          agentId: 'chief',
          path: 'work/jobs',
          entries: [],
          totalEntries: 0,
          offset: 0,
        }),
        'sessions.processes.list': () => ({
          sessionId: 's1',
          truncated: false,
          processes: [
            {
              processId: 'p1',
              instanceId: 'i1',
              name: 'npm test',
              status: 'running',
              startedAt: '2026-11-17T10:01:00.000Z',
              tail: '',
              truncated: false,
              canStop: true,
            },
          ],
        }),
        'cron.runs': () => ({ runs: [] }),
      }),
      { agentId: 'chief' },
      {},
      Date.parse('2026-11-17T10:05:00.000Z'),
    )
    expect(snap.jobs).toEqual([])
  })
})
