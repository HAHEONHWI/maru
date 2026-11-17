/** Desktop IPC surface for orchestrated jobs (spec 0021). */

export type {
  JobKind,
  JobLinks,
  JobRecord,
  JobSource,
  JobStatus,
  JobView,
  JobWhere,
} from '@chaeyn/maru-jobs'

export type JobsListInput = {
  readonly agentId: string
  /** When set, only jobs for this parent session (plus native children). */
  readonly sessionKey?: string
}

export type JobsGap =
  'workspace-list' | 'workspace-get' | 'files-allowlist' | 'processes' | 'cron-runs'

export type JobsSnapshot = {
  readonly agentId: string
  readonly sessionKey: string | null
  readonly jobs: readonly import('@chaeyn/maru-jobs').JobView[]
  readonly gaps: readonly JobsGap[]
  readonly fetchedAt: number
  readonly error?: string
}

export type JobsDismissInput = {
  readonly agentId: string
  readonly jobId: string
}

export interface JobsApi {
  list(input: JobsListInput): Promise<JobsSnapshot>
  watch(input: JobsListInput, callback: (snapshot: JobsSnapshot) => void): () => void
  dismiss(input: JobsDismissInput): Promise<{ ok: true } | { ok: false; error: string }>
}

export const JOBS_CHANNELS = {
  list: 'jobs:list',
  watch: 'jobs:watch-start',
  watchPush: 'jobs:watch-push',
  watchStop: 'jobs:watch-stop',
  dismiss: 'jobs:dismiss',
} as const
