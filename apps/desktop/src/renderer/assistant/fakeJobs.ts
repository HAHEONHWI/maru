import type { JobsApi, JobsSnapshot } from '../../shared/jobs'

const sample: JobsSnapshot = {
  agentId: 'chief',
  sessionKey: 'agent:chief:main',
  fetchedAt: Date.now(),
  gaps: [],
  jobs: [
    {
      version: 1,
      id: '20261117-demo',
      title: 'Demo local agent',
      kind: 'local-agent',
      where: { kind: 'gateway', label: 'gateway host' },
      status: 'running',
      startedAt: new Date(Date.now() - 120_000).toISOString(),
      updatedAt: new Date().toISOString(),
      progress: 'Installing deps',
      parentSessionKey: 'agent:chief:main',
      agentId: 'chief',
      stoppable: true,
      source: 'record',
      stale: false,
    },
  ],
}

export function createFakeJobs(): JobsApi {
  let snapshot = sample
  const listeners = new Set<(next: JobsSnapshot) => void>()
  return {
    list: async (input) => ({
      ...snapshot,
      agentId: input.agentId,
      sessionKey: input.sessionKey ?? null,
    }),
    watch: (input, callback) => {
      const push = (next: JobsSnapshot) =>
        callback({ ...next, agentId: input.agentId, sessionKey: input.sessionKey ?? null })
      listeners.add(push)
      push(snapshot)
      return () => {
        listeners.delete(push)
      }
    },
    dismiss: async (input) => {
      snapshot = {
        ...snapshot,
        jobs: snapshot.jobs.filter((job) => job.id !== input.jobId),
        fetchedAt: Date.now(),
      }
      for (const listener of listeners) listener(snapshot)
      return { ok: true }
    },
  }
}
