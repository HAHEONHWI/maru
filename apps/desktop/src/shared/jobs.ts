/** Desktop IPC surface for Workers (spec 0021). Package path stays @chaeyn/maru-jobs. */

export type {
  JobKind,
  JobLinks,
  JobRecord,
  JobSource,
  JobStatus,
  JobView,
  JobWhere,
  WorkerAttach,
  WorkerCapability,
  WorkerControlChannel,
  WorkerKind,
  WorkerLinks,
  WorkerRecord,
  WorkerSource,
  WorkerStatus,
  WorkerView,
  WorkerWhere,
} from '@chaeyn/maru-jobs'

export type WorkersListInput = {
  readonly agentId: string
  readonly sessionKey?: string
}

export type JobsListInput = WorkersListInput

export type WorkersGap =
  | 'workspace-list'
  | 'workspace-get'
  | 'files-allowlist'
  | 'processes'
  | 'cron-runs'
  | 'control-write'
  | 'sessions-send'

export type JobsGap = WorkersGap

export type WorkersSnapshot = {
  readonly agentId: string
  readonly sessionKey: string | null
  readonly workers: readonly import('@chaeyn/maru-jobs').WorkerView[]
  readonly jobs: readonly import('@chaeyn/maru-jobs').WorkerView[]
  readonly gaps: readonly WorkersGap[]
  readonly fetchedAt: number
  readonly error?: string
}

export type JobsSnapshot = WorkersSnapshot

/** One watch's snapshot, tagged so it reaches only the subscriber that started that watch. */
export type WorkersWatchPush = { readonly watchId: string; readonly snapshot: WorkersSnapshot }

export type WorkersDismissInput = {
  readonly agentId: string
  readonly workerId: string
}

export type JobsDismissInput = {
  readonly agentId: string
  readonly jobId: string
}

export type WorkersSteerInput = {
  readonly agentId: string
  readonly workerId: string
  readonly text: string
}

export type WorkersStopInput = {
  readonly agentId: string
  readonly workerId: string
}

export type WorkersTakeControlInput = {
  readonly agentId: string
  readonly workerId: string
}

export type WorkersReleaseInput = {
  readonly agentId: string
  readonly workerId: string
}

export type WorkersControlResult =
  { readonly ok: true } | { readonly ok: false; readonly error: string }

/** Take control hands back the live terminal to attach to and where it runs. */
export type WorkersTakeControlResult =
  | {
      readonly ok: true
      readonly attach: import('@chaeyn/maru-jobs').WorkerAttach
      readonly where: import('@chaeyn/maru-jobs').WorkerWhere
    }
  | { readonly ok: false; readonly error: string }

export interface WorkersApi {
  list(input: WorkersListInput): Promise<WorkersSnapshot>
  watch(input: WorkersListInput, callback: (snapshot: WorkersSnapshot) => void): () => void
  dismiss(input: WorkersDismissInput | JobsDismissInput): Promise<WorkersControlResult>
  steer(input: WorkersSteerInput): Promise<WorkersControlResult>
  stop(input: WorkersStopInput): Promise<WorkersControlResult>
  takeControl(input: WorkersTakeControlInput): Promise<WorkersTakeControlResult>
  release(input: WorkersReleaseInput): Promise<WorkersControlResult>
  /** Re-runs a CI or PR Worker through its provider adapter. */
  rerun(input: WorkersStopInput): Promise<WorkersControlResult>
}

export type JobsApi = WorkersApi

export const WORKERS_CHANNELS = {
  list: 'workers:list',
  watch: 'workers:watch-start',
  watchPush: 'workers:watch-push',
  watchStop: 'workers:watch-stop',
  dismiss: 'workers:dismiss',
  steer: 'workers:steer',
  stop: 'workers:stop',
  takeControl: 'workers:take-control',
  release: 'workers:release',
  rerun: 'workers:rerun',
} as const

export const JOBS_CHANNELS = {
  list: WORKERS_CHANNELS.list,
  watch: WORKERS_CHANNELS.watch,
  watchPush: WORKERS_CHANNELS.watchPush,
  watchStop: WORKERS_CHANNELS.watchStop,
  dismiss: WORKERS_CHANNELS.dismiss,
} as const
