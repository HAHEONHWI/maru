import { useEffect, useMemo, useState } from 'react'
import * as Switch from '@radix-ui/react-switch'
import type { JobStatus, JobView } from '@chaeyn/maru-jobs'
import type { SessionKey } from '../../shared/runs'
import { openSessionInPane } from '../workspace/workspaceStore'
import { NewRunDialog, NewTerminalButton } from '../runs/LaunchDialogs'
import { RunsSection } from '../runs/RunsSection'
import { TerminalsSection } from '../runs/TerminalsSection'
import { botConnection, serverOfflineSummary } from './connection'
import { useAssistant } from './context'
import { formatDuration } from './format'
import { Icon } from './icons'
import { isRoutineWorker } from './jobEvents'
import { runOptimisticMutation } from './optimisticMutation'
import { useJobs } from './useJobs'
import { isLiveWorker } from './workerView'
import { selectCurrentAgent, type AssistantState } from './store'

type StatusFilter = 'all' | JobStatus

const STATUS_FILTERS: StatusFilter[] = [
  'all',
  'running',
  'waiting',
  'blocked',
  'queued',
  'stale',
  'done',
  'failed',
  'cancelled',
]

function openInPane(key: SessionKey): void {
  openSessionInPane(key)
}

function JobRow({
  job,
  now,
  onDismiss,
}: {
  job: JobView
  now: number
  onDismiss(jobId: string): void
}) {
  const start = Date.parse(job.startedAt)
  const elapsed = Number.isFinite(start) ? formatDuration(Math.max(0, now - start)) : null
  return (
    <li>
      <div className="runs-row activity-run-row" data-kind="job" data-status={job.status}>
        <span className="runs-row-head">
          <span className="run-state-dot" aria-hidden="true" data-status={job.status} />
          <span className="runs-row-name">{job.title}</span>
          {elapsed && (
            <span className="runs-row-elapsed" aria-hidden="true">
              {elapsed}
            </span>
          )}
        </span>
        <span className="runs-row-meta">
          <span>{job.where.label}</span>
          <span aria-hidden="true">·</span>
          <span>
            {job.stale || job.status === 'stale'
              ? 'unknown/stale'
              : job.stopRequested && isLiveWorker(job)
                ? 'stopping'
                : job.status}
          </span>
          <span aria-hidden="true">·</span>
          <span>{job.kind}</span>
          {job.progress && (
            <>
              <span aria-hidden="true">·</span>
              <span>{job.progress}</span>
            </>
          )}
        </span>
        <span className="job-row-actions">
          {job.links?.url && (
            <a className="link-button" href={job.links.url} target="_blank" rel="noreferrer">
              Open
            </a>
          )}
          {(job.seen === undefined
            ? job.stale || job.status === 'stale'
            : !job.seen && !isLiveWorker(job)) && (
            <button type="button" className="link-button" onClick={() => onDismiss(job.id)}>
              Dismiss
            </button>
          )}
        </span>
      </div>
    </li>
  )
}

/** Workers rail: orchestrated workers plus New terminal / New run and location runs. */
export function JobsPanel({
  state,
  agentId,
  now,
}: {
  state: AssistantState
  agentId: string | null
  now: number
}) {
  const { workers: api } = useAssistant()
  const agent = selectCurrentAgent(state)
  const link = botConnection(state.index, agent)
  const sessionKey = state.view?.session?.kind === 'existing' ? state.view.session.key : null
  const snapshot = useJobs(agentId, sessionKey)
  const serverNote = link.backend === 'maru-server' ? serverOfflineSummary(link.status) : null
  const [filter, setFilter] = useState<StatusFilter>('all')
  const [showRoutines, setShowRoutines] = useState(false)
  const [dismissed, setDismissed] = useState<string[]>([])

  const allRows = snapshot?.workers
  const hasRoutines = useMemo(() => (allRows ?? []).some(isRoutineWorker), [allRows])
  const jobs = useMemo(() => {
    const hidden = new Set(dismissed)
    const rows = (allRows ?? []).filter(
      (job) => !hidden.has(job.id) && (showRoutines || !isRoutineWorker(job)),
    )
    if (filter === 'all') return rows
    return rows.filter((job) => job.status === filter || (filter === 'stale' && job.stale))
  }, [allRows, filter, showRoutines, dismissed])

  const gaps = snapshot?.gaps.join(', ')
  useEffect(() => {
    if (gaps) console.debug(`[workers] Gateway gaps: ${gaps}`)
  }, [gaps])

  if (!window.maru?.runs && !api) {
    return <p className="runs-note">Workers need the desktop app.</p>
  }

  return (
    <div className="jobs-panel rail-cards">
      <div className="runs-toolbar">
        {window.maru?.runs && (
          <>
            <NewTerminalButton />
            <NewRunDialog />
          </>
        )}
      </div>

      <section className="rail-card" aria-labelledby="rail-jobs">
        <h3 className="rail-card-title" id="rail-jobs">
          <Icon name="bolt" size={14} />
          Workers{agent ? ` · ${agent.name}` : ''}
        </h3>
        <div className="job-filters" role="toolbar" aria-label="Filter workers by status">
          {STATUS_FILTERS.map((value) => (
            <button
              key={value}
              type="button"
              className="job-filter"
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
            >
              {value}
            </button>
          ))}
        </div>
        {hasRoutines && (
          <div className="job-routines-toggle">
            <label htmlFor="jobs-show-routines">Show routine runs</label>
            <Switch.Root
              id="jobs-show-routines"
              className="switch"
              checked={showRoutines}
              onCheckedChange={setShowRoutines}
            >
              <Switch.Thumb className="switch-thumb" />
            </Switch.Root>
          </div>
        )}
        {link.backend === 'gateway' && snapshot?.error && (
          <p className="runs-note">{snapshot.error}</p>
        )}
        {serverNote ? (
          <p className="runs-note" role="status">
            {serverNote.text}
          </p>
        ) : jobs.length === 0 ? (
          <p className="runs-note">
            {link.backend === 'gateway' ? 'No workers for this bot.' : 'No Workers yet.'}
          </p>
        ) : (
          <ul className="rail-list">
            {jobs.map((job) => (
              <JobRow
                key={job.id}
                job={job}
                now={now}
                onDismiss={(jobId) => {
                  if (!agentId || !api) return
                  void runOptimisticMutation({
                    failureLabel: "Couldn't dismiss worker",
                    apply() {
                      if (link.backend === 'gateway') {
                        setDismissed((current) =>
                          current.includes(jobId) ? current : [...current, jobId],
                        )
                      }
                      return jobId
                    },
                    rollback(id) {
                      setDismissed((current) => current.filter((row) => row !== id))
                    },
                    commit: () => api.dismiss({ agentId, workerId: jobId }),
                  })
                }}
              />
            ))}
          </ul>
        )}
      </section>

      {window.maru?.runs && (
        <>
          <TerminalsSection onOpen={openInPane} />
          <RunsSection onOpen={openInPane} />
        </>
      )}
    </div>
  )
}
