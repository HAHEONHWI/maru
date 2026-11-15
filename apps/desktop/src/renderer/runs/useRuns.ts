import { useEffect, useState, useSyncExternalStore } from 'react'
import type { RunSummary } from '../../shared/runs'

const POLL_MS = 2000

export interface RunsSnapshot {
  readonly runs: readonly RunSummary[] | null
  readonly error: boolean
}

let snapshot: RunsSnapshot = { runs: null, error: false }
const listeners = new Set<() => void>()
let poller: { kind: 'idle' } | { kind: 'polling' } | { kind: 'waiting'; timer: number } = {
  kind: 'idle',
}

async function poll(): Promise<void> {
  poller = { kind: 'polling' }
  try {
    snapshot = { runs: await window.maru.runs.list(), error: false }
  } catch {
    snapshot = { runs: snapshot.runs, error: true }
  }
  for (const listener of listeners) listener()
  poller =
    listeners.size > 0
      ? { kind: 'waiting', timer: window.setTimeout(() => void poll(), POLL_MS) }
      : { kind: 'idle' }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (poller.kind === 'idle') void poll()
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && poller.kind === 'waiting') {
      clearTimeout(poller.timer)
      poller = { kind: 'idle' }
    }
  }
}

/** Background runs, polled every 2 s while any component shows them. */
export function useRuns(): RunsSnapshot {
  return useSyncExternalStore(subscribe, () => snapshot)
}

export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])
  return now
}
