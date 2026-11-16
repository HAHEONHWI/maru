/**
 * Lets the palette (and later the new-pane picker) open New terminal / New run
 * without importing the dialog components (they live in the Runs tab).
 *
 * Requests may arrive before the Runs tab mounts; they stay pending until a
 * matching subscriber appears.
 */

export type LaunchKind = 'terminal' | 'run'

type Listener = (kind: LaunchKind) => void

const listeners = new Set<Listener>()
const pending: LaunchKind[] = []

export function subscribeLaunchRequest(listener: Listener): () => void {
  listeners.add(listener)
  if (pending.length > 0) {
    const queued = pending.splice(0, pending.length)
    queueMicrotask(() => {
      for (const kind of queued) listener(kind)
    })
  }
  return () => {
    listeners.delete(listener)
  }
}

export function requestLaunch(kind: LaunchKind): void {
  if (listeners.size === 0) {
    pending.push(kind)
    return
  }
  for (const listener of listeners) listener(kind)
}

/** Test helper. */
export function resetLaunchRequests(): void {
  listeners.clear()
  pending.length = 0
}
