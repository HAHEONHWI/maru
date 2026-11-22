import type { RunControl, SessionKey } from '../../shared/runs'

type Listener = (control: RunControl) => void

const listeners = new Map<SessionKey, Set<Listener>>()
const pending = new Map<SessionKey, RunControl>()

export function requestRunControl(key: SessionKey, control: RunControl): void {
  const open = listeners.get(key)
  if (open && open.size > 0) {
    pending.delete(key)
    for (const listener of open) listener(control)
    return
  }
  if (control === 'control') pending.set(key, control)
  else pending.delete(key)
}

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
