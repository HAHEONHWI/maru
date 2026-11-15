import { useEffect, useState, useSyncExternalStore } from 'react'
import type { RunId, RunsListing, RunSummary } from '../../shared/runs'

/** Polls only while a runs view is mounted, such as the Activity or Runs tab. */
const POLL_MS = 3000

export interface RunsSnapshot {
  readonly runs: readonly RunSummary[] | null
  readonly source: RunsListing['source'] | null
  /** The source answered with a problem, such as an ssh auth failure. */
  readonly problem: string | null
  /** The bridge call itself failed. */
  readonly error: boolean
}

let snapshot: RunsSnapshot = { runs: null, source: null, problem: null, error: false }
const listeners = new Set<() => void>()
let poller: { kind: 'idle' } | { kind: 'polling' } | { kind: 'waiting'; timer: number } = {
  kind: 'idle',
}

async function poll(): Promise<void> {
  poller = { kind: 'polling' }
  try {
    const { runs, source, problem } = await window.maru.runs.list()
    snapshot = { runs, source, problem, error: false }
  } catch {
    snapshot = { ...snapshot, error: true }
  }
  for (const listener of listeners) listener()
  poller =
    listeners.size > 0
      ? { kind: 'waiting', timer: window.setTimeout(() => void poll(), POLL_MS) }
      : { kind: 'idle' }
}

/** Polls right away, for example after the runs source changed. */
export function refreshRuns(): void {
  if (poller.kind !== 'waiting') return
  clearTimeout(poller.timer)
  void poll()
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

export function useRuns(): RunsSnapshot {
  return useSyncExternalStore(subscribe, () => snapshot)
}

let openRun: RunId | null = null
const openListeners = new Set<() => void>()

/** The run the Runs tab shows, shared so the Activity tab can open one. */
export function setOpenRun(id: RunId | null): void {
  openRun = id
  for (const listener of openListeners) listener()
}

export function useOpenRun(): RunId | null {
  return useSyncExternalStore(
    (listener) => {
      openListeners.add(listener)
      return () => openListeners.delete(listener)
    },
    () => openRun,
  )
}

export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])
  return now
}
