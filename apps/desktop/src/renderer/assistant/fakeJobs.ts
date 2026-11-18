import type {
  JobsDismissInput,
  WorkersApi,
  WorkersDismissInput,
  WorkersSnapshot,
} from '../../shared/jobs'

const sampleWorker = {
  version: 1 as const,
  id: '20261117-demo',
  title: 'Demo local agent',
  kind: 'local-agent' as const,
  where: { kind: 'gateway' as const, label: 'gateway host' },
  status: 'running' as const,
  startedAt: new Date(Date.now() - 120_000).toISOString(),
  updatedAt: new Date().toISOString(),
  progress: 'Installing deps',
  instruction: 'Install dependencies, then run the unit tests and report failures.',
  engine: 'claude',
  output: 'Installing deps…\nadded 412 packages in 9s',
  attach: { kind: 'tmux' as const, target: 'maru-jobs:20261117-demo' },
  parentSessionKey: 'agent:chief:main',
  agentId: 'chief',
  stoppable: true,
  source: 'record' as const,
  stale: false,
  capabilities: ['steer', 'takeControl', 'release', 'stop'] as const,
  control: { kind: 'file' as const, path: 'work/jobs/20261117-demo.control.json' },
  links: { logPath: 'work/jobs/20261117-demo.log' },
}

const sample: WorkersSnapshot = {
  agentId: 'chief',
  sessionKey: 'agent:chief:main',
  fetchedAt: Date.now(),
  gaps: [],
  workers: [sampleWorker],
  jobs: [sampleWorker],
}

function workerIdOf(input: WorkersDismissInput | JobsDismissInput): string {
  return 'workerId' in input ? input.workerId : input.jobId
}

export function createFakeJobs(): WorkersApi {
  let snapshot = sample
  const listeners = new Set<(next: WorkersSnapshot) => void>()
  const pushAll = () => {
    for (const listener of listeners) listener(snapshot)
  }
  return {
    list: async (input) => ({
      ...snapshot,
      agentId: input.agentId,
      sessionKey: input.sessionKey ?? null,
    }),
    watch: (input, callback) => {
      const push = (next: WorkersSnapshot) =>
        callback({ ...next, agentId: input.agentId, sessionKey: input.sessionKey ?? null })
      listeners.add(push)
      push(snapshot)
      return () => {
        listeners.delete(push)
      }
    },
    dismiss: async (input) => {
      const id = workerIdOf(input)
      const workers = snapshot.workers.filter((worker) => worker.id !== id)
      snapshot = { ...snapshot, workers, jobs: workers, fetchedAt: Date.now() }
      pushAll()
      return { ok: true }
    },
    steer: async (input) => {
      if (!input.text.trim()) return { ok: false, error: 'Steer needs a message.' }
      const workers = snapshot.workers.map((worker) =>
        worker.id === input.workerId
          ? {
              ...worker,
              progress: `Steered: ${input.text.slice(0, 80)}`,
              output: `${worker.output ?? ''}\n${input.text}`,
              updatedAt: new Date().toISOString(),
            }
          : worker,
      )
      snapshot = { ...snapshot, workers, jobs: workers, fetchedAt: Date.now() }
      pushAll()
      return { ok: true }
    },
    stop: async (input) => {
      const workers = snapshot.workers.map((worker) =>
        worker.id === input.workerId
          ? {
              ...worker,
              status: 'cancelled' as const,
              progress: 'Stopped',
              updatedAt: new Date().toISOString(),
            }
          : worker,
      )
      snapshot = { ...snapshot, workers, jobs: workers, fetchedAt: Date.now() }
      pushAll()
      return { ok: true }
    },
    takeControl: async (input) => {
      const worker = snapshot.workers.find((row) => row.id === input.workerId)
      if (!worker) return { ok: false, error: 'Worker not found.' }
      if (!worker.capabilities.includes('takeControl') || !worker.attach) {
        return { ok: false, error: 'This worker has no terminal to take control of.' }
      }
      return { ok: true, attach: worker.attach, where: worker.where }
    },
    release: async () => ({ ok: true }),
    rerun: async () => ({ ok: true }),
  }
}
