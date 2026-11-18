/**
 * Lets the palette and the New pane picker open New run without importing the
 * dialog. The workspace mounts the one subscriber, so opening it never needs
 * the right rail.
 *
 * Requests may arrive before that subscriber mounts; they stay pending until it does.
 */

export type RunLaunchRequest = { readonly intoPaneId?: string }

type Listener = (request: RunLaunchRequest) => void

const listeners = new Set<Listener>()
const pending: RunLaunchRequest[] = []

export function subscribeRunLaunch(listener: Listener): () => void {
  listeners.add(listener)
  if (pending.length > 0) {
    const queued = pending.splice(0, pending.length)
    queueMicrotask(() => {
      for (const request of queued) listener(request)
    })
  }
  return () => {
    listeners.delete(listener)
  }
}

export function requestNewRun(request: RunLaunchRequest = {}): void {
  if (listeners.size === 0) {
    pending.push(request)
    return
  }
  for (const listener of listeners) listener(request)
}

/** Test helper. */
export function resetLaunchRequests(): void {
  listeners.clear()
  pending.length = 0
}
