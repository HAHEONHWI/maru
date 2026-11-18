import { TERMINAL_JOB_STATUSES, type JobView } from '@chaeyn/maru-jobs'

/** Cron and heartbeat runs. They already show as routine cards, so Worker surfaces hide them. */
export function isRoutineWorker(job: JobView): boolean {
  return job.kind === 'cron'
}

export function liveJobCards(jobs: readonly JobView[]): JobView[] {
  return jobs.filter((job) => !TERMINAL_JOB_STATUSES.has(job.status) && !isRoutineWorker(job))
}
