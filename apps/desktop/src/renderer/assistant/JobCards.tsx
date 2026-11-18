import { useState } from 'react'
import type { JobView } from '@chaeyn/maru-jobs'
import { formatDuration } from './format'
import { Icon } from './icons'
import { liveJobCards } from './jobEvents'
import { useAssistant } from './context'
import { runOptimisticMutation } from './optimisticMutation'

function elapsed(job: JobView, now: number): string {
  const start = Date.parse(job.startedAt)
  if (!Number.isFinite(start)) return ''
  return formatDuration(Math.max(0, now - start))
}

function statusLabel(job: JobView): string {
  if (job.stale || job.status === 'stale') return 'unknown/stale'
  return job.status
}

export function JobCards({
  jobs,
  agentId,
  now,
}: {
  jobs: readonly JobView[]
  agentId: string
  now: number
}) {
  const { jobs: api } = useAssistant()
  const [dismissed, setDismissed] = useState<string[]>([])
  const live = liveJobCards(jobs).filter((job) => !dismissed.includes(job.id))
  if (live.length === 0) return null

  return (
    <section className="job-cards" aria-label="Live jobs">
      <ul className="job-card-list">
        {live.map((job) => (
          <li key={job.id} className="job-card" data-status={job.status} data-stale={job.stale}>
            <div className="job-card-head">
              <span className="job-card-title">{job.title}</span>
              <span className="job-card-elapsed">{elapsed(job, now)}</span>
            </div>
            <p className="job-card-meta">
              <span>{job.where.label}</span>
              <span aria-hidden="true">·</span>
              <span data-status={job.status}>{statusLabel(job)}</span>
              {job.progress && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="job-card-progress">{job.progress}</span>
                </>
              )}
            </p>
            <div className="job-card-actions">
              {job.links?.url && (
                <a className="link-button" href={job.links.url} target="_blank" rel="noreferrer">
                  Open
                </a>
              )}
              {job.links?.prUrl && (
                <a className="link-button" href={job.links.prUrl} target="_blank" rel="noreferrer">
                  PR
                </a>
              )}
              {job.links?.logPath && (
                <span className="job-card-log" title={job.links.logPath}>
                  <Icon name="fileText" size={12} />
                  Log
                </span>
              )}
              {(job.stale || job.status === 'stale') && (
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    if (!api) return
                    void runOptimisticMutation({
                      failureLabel: "Couldn't dismiss worker",
                      apply() {
                        setDismissed((current) =>
                          current.includes(job.id) ? current : [...current, job.id],
                        )
                        return job.id
                      },
                      rollback(id) {
                        setDismissed((current) => current.filter((row) => row !== id))
                      },
                      commit: () => api.dismiss({ agentId, jobId: job.id }),
                    })
                  }}
                >
                  Dismiss
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
