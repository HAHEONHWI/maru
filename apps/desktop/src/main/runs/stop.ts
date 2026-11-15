import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { RunId, StopResult } from '../../shared/runs'
import type { RunsAudit } from './audit'
import type { RunRecord } from './discovery'
import type { Tmux } from './tmux'
import { isWindowAlive, windowArg } from './tmux-target'

export const STOP_GRACE_MS = 5000

interface StopDeps {
  readonly tmux: Tmux
  readonly audit: RunsAudit
  readonly graceMs?: number
}

async function markStopped(dir: string): Promise<void> {
  try {
    await writeFile(join(dir, '.stopped'), `${new Date().toISOString()}\n`, {
      flag: 'wx',
      mode: 0o600,
    })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
}

/**
 * Spec 0005 stop: mark `.stopped`, send Ctrl-C, and close the window if it
 * outlives the grace period. Concurrent stops of one run share one attempt.
 */
export function createStopper({ tmux, audit, graceMs = STOP_GRACE_MS }: StopDeps) {
  const inFlight = new Map<RunId, Promise<StopResult>>()

  async function stop(run: RunRecord): Promise<StopResult> {
    const { target, summary } = run
    if (!target || !summary.live || (summary.state !== 'running' && summary.state !== 'stopped')) {
      return { ok: false, reason: 'This run is not running.' }
    }
    await markStopped(run.dir)
    void audit({ action: 'stop', runId: summary.id, detail: { graceMs } })
    // ended_at stays the wrapper's to write: it alone observes the process exit.
    await tmux(['send-keys', '-t', windowArg(target), 'C-c'])
    await new Promise((resolve) => setTimeout(resolve, graceMs))
    if (await isWindowAlive(tmux, target)) await tmux(['kill-window', '-t', windowArg(target)])
    return { ok: true }
  }

  return (run: RunRecord): Promise<StopResult> => {
    const id = run.summary.id
    const pending = inFlight.get(id)
    if (pending) return pending
    const attempt = stop(run).finally(() => inFlight.delete(id))
    inFlight.set(id, attempt)
    return attempt
  }
}
