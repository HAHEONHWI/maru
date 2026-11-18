import type { RunControl, SessionKey } from '../../shared/runs'

type Listener = (control: RunControl) => void

const listeners = new Map<SessionKey, Set<Listener>>()
const pending = new Map<SessionKey, RunControl>()

/**
 * Asks the terminal pane showing `key` to switch control. A pane that is not
 * attached yet picks the request up when it attaches, so Take control can
 * open the pane and hand it the keyboard in one step.
 */
export function requestRunControl(key: SessionKey, control: RunControl): void {
  const open = listeners.get(key)
  if (open && open.size > 0) {
    pending.delete(key)
    for (const listener of open) listener(control)
    return
  }
  // Releasing a pane that is not open leaves nothing to hand back.
  if (control === 'control') pending.set(key, control)
  else pending.delete(key)
}

/** The control a pane should switch to right after it attaches, if any. */
export function takePendingRunControl(key: SessionKey): RunControl | null {
  const control = pending.get(key) ?? null
  pending.delete(key)
  return control
}

export function onRunControlRequest(key: SessionKey, listener: Listener): () => void {
  const set = listeners.get(key) ?? new Set<Listener>()
  set.add(listener)
  listeners.set(key, set)
  return () => {
    set.delete(listener)
    if (set.size === 0) listeners.delete(key)
  }
}
