import {
  RUNS_CHANNEL as RUNNER_CHANNEL,
  type RunsApi as RunnerApi,
  type SessionKey,
} from '@chaeyn/maru-runner/model'
import type { RemoteShell } from './remote-shell'

export * from '@chaeyn/maru-runner/model'

export const RUNS_CHANNEL = { ...RUNNER_CHANNEL, remote: 'runs:remote' } as const

export interface RunsApi extends RunnerApi {
  onRemote(key: SessionKey, callback: (remote: RemoteShell | null) => void): () => void
}
