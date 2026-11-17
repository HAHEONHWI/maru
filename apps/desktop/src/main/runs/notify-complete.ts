import type { LocationId, RunState, WorkspacesSettings } from '../../shared/runs'
import type { RunRecord } from './discovery'
import type { RunsSource } from './source'

export interface NotifySendInput {
  readonly sessionKey: string
  readonly message: string
  readonly idempotencyKey: string
}

export type NotifySendResult =
  { readonly ok: true } | { readonly ok: false; readonly error: string }

export interface NotifyCompleteHost {
  readonly send: (input: NotifySendInput) => Promise<NotifySendResult>
}

const REMOTE_POLL_MS = 5_000

const STATE_WORD: Record<RunState, string> = {
  succeeded: 'succeeded',
  failed: 'failed',
  stopped: 'stopped',
  interrupted: 'interrupted',
  running: 'running',
}

/** Stable across restarts so a duplicate send after a crash is a no-op at the Gateway. */
export function completionIdempotencyKey(location: LocationId, id: string): string {
  return `maru-run-complete:${location}/${id}`
}

/**
 * Secret-free completion note for the owning bot. No prompt, no tty.log, no
 * env — only the run id, where it ran, outcome, and where the result lives.
 */
export function completionMessage(input: {
  readonly id: string
  readonly locationLabel: string
  readonly locationId: LocationId
  readonly state: RunState
  readonly runDir: string
  readonly resultFirstLine: string | null
}): string {
  const outcome = STATE_WORD[input.state] ?? input.state
  const resultPath = `${input.runDir.replace(/\/$/, '')}/result.md`
  const lines = [
    `Maru run finished: ${input.id}`,
    `Location: ${input.locationLabel} (${input.locationId})`,
    `Outcome: ${outcome}`,
    `Result: ${resultPath}`,
  ]
  if (input.resultFirstLine) lines.push(`Summary: ${input.resultFirstLine}`)
  return lines.join('\n')
}

export function shouldNotify(
  settings: WorkspacesSettings,
  summary: RunRecord['summary'],
): summary is RunRecord['summary'] & { ownerSession: string } {
  if (!settings.notifyRunComplete) return false
  if (!summary.notifyComplete) return false
  if (summary.reported) return false
  if (!summary.ownerSession) return false
  return summary.state !== 'running'
}

/**
 * Watches every location for finished runs and sends one Gateway chat.send to
 * the owning session. Local uses the runs-root fs.watch; remotes poll every
 * few seconds (no remote filesystem events). `.reported` after a successful
 * send, plus a stable idempotency key, keep the event exactly once across
 * Maru restarts.
 */
export function createCompletionNotifier(host: NotifyCompleteHost): {
  readonly scan: (sources: Iterable<RunsSource>, settings: WorkspacesSettings) => Promise<void>
  readonly startRemotePoll: (
    getSources: () => Promise<{ sources: Iterable<RunsSource>; settings: WorkspacesSettings }>,
  ) => () => void
  readonly dispose: () => void
} {
  const inFlight = new Set<string>()
  let disposed = false
  let remoteTimer: ReturnType<typeof setInterval> | null = null

  async function reportOne(source: RunsSource, record: RunRecord, settings: WorkspacesSettings) {
    if (!shouldNotify(settings, record.summary)) return
    const flightKey = `${source.location.id}/${record.summary.id}`
    if (inFlight.has(flightKey)) return
    inFlight.add(flightKey)
    try {
      if (disposed) return
      const message = completionMessage({
        id: record.summary.id,
        locationLabel: source.location.label,
        locationId: source.location.id,
        state: record.summary.state,
        runDir: record.dir,
        resultFirstLine: record.summary.resultFirstLine,
      })
      const sent = await host.send({
        sessionKey: record.summary.ownerSession,
        message,
        idempotencyKey: completionIdempotencyKey(source.location.id, record.summary.id),
      })
      if (!sent.ok) {
        console.error(`runs: completion notify failed for ${flightKey}: ${sent.error}`)
        return
      }
      // Exclusive create: a racing second Maru (or scan) that also sent still
      // lands one `.reported`, and the Gateway idempotency key covers the race.
      await source.markReported(record)
    } catch (error) {
      console.error(`runs: completion notify error for ${flightKey}:`, error)
    } finally {
      inFlight.delete(flightKey)
    }
  }

  async function scan(sources: Iterable<RunsSource>, settings: WorkspacesSettings) {
    if (disposed || !settings.notifyRunComplete) return
    for (const source of sources) {
      try {
        const { records } = await source.list()
        for (const record of records) {
          await reportOne(source, record, settings)
        }
      } catch (error) {
        console.error(`runs: completion scan failed for ${source.location.id}:`, error)
      }
    }
  }

  return {
    scan,
    startRemotePoll(getSources) {
      if (remoteTimer) clearInterval(remoteTimer)
      const tick = () => {
        void getSources()
          .then(({ sources, settings }) => {
            const remotes = [...sources].filter((source) => source.location.kind === 'ssh')
            return scan(remotes, settings)
          })
          .catch((error: unknown) => console.error('runs: remote completion poll:', error))
      }
      // No immediate tick: callers scan once after the registry is ready.
      // A sync tick that awaited registry during build would deadlock.
      remoteTimer = setInterval(tick, REMOTE_POLL_MS)
      return () => {
        if (remoteTimer) clearInterval(remoteTimer)
        remoteTimer = null
      }
    },
    dispose() {
      disposed = true
      if (remoteTimer) clearInterval(remoteTimer)
      remoteTimer = null
      inFlight.clear()
    },
  }
}
