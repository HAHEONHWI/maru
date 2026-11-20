import type { WorkerView } from '@chaeyn/maru-jobs'
import { isLiveWorker } from './workerView'

/**
 * The follow-up composer's Stop button, like the chat composer's:
 * - `hidden`: the Worker is idle or finished, or cannot be stopped (no `stop` capability).
 * - `stop`: the Worker is live and Stop sends its stop control.
 * - `stopping`: a stop was sent for this run and the Worker has not finished yet.
 */
export type WorkerStopButton = 'hidden' | 'stop' | 'stopping'

/**
 * `stopRequestedFor` is the `startedAt` of the run a stop was sent for, so a
 * re-run of the same Worker starts with a fresh Stop button.
 */
export function workerStopButton(
  worker: WorkerView,
  { canControl, stopRequestedFor }: { canControl: boolean; stopRequestedFor: string | null },
): WorkerStopButton {
  if (!canControl || !worker.capabilities.includes('stop') || !isLiveWorker(worker)) {
    return 'hidden'
  }
  return worker.stopRequested || stopRequestedFor === worker.startedAt ? 'stopping' : 'stop'
}
