import { TERMINAL_JOB_STATUSES, type JobView } from '@chaeyn/maru-jobs'
import type { LocalSystemEvent } from './conversationFeed'

const seenTerminal = new Set<string>()

/** Cron and heartbeat runs. They already show as routine cards, so Worker surfaces hide them. */
export function isRoutineWorker(job: JobView): boolean {
  return job.kind === 'cron'
}

export function resetJobEventMemory(): void {
  seenTerminal.clear()
}

/**
 * Emit one local system event the first time each job reaches a terminal status.
 */
export function jobFinishedEvents(
  agentId: string,
  jobs: readonly JobView[],
  nowMs: number = Date.now(),
): LocalSystemEvent[] {
  const events: LocalSystemEvent[] = []
  for (const job of jobs) {
    if (!TERMINAL_JOB_STATUSES.has(job.status) || isRoutineWorker(job)) continue
    const key = `${agentId}:${job.id}:${job.status}`
    if (seenTerminal.has(key)) continue
    seenTerminal.add(key)
    const label =
      job.status === 'done'
        ? `Worker finished · ${job.title}`
        : job.status === 'cancelled'
          ? `Worker cancelled · ${job.title}`
          : `Worker failed · ${job.title}`
    events.push({
      id: `job-event:${key}`,
      agentId,
      at: nowMs,
      event: {
        kind: 'background-task',
        label,
        rawText: label,
      },
    })
  }
  return events
}

export function liveJobCards(jobs: readonly JobView[]): JobView[] {
  return jobs.filter((job) => !TERMINAL_JOB_STATUSES.has(job.status) && !isRoutineWorker(job))
}
