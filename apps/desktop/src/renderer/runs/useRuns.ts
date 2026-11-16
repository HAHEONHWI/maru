import { useEffect, useState, useSyncExternalStore } from 'react'
import type { RunId, RunsListing, RunSummary } from '../../shared/runs'

/**
 * Local roots refresh from fs.watch (runs:changed). Polling is a backup and
 * the only path for ssh sources. Idle views keep a longer interval.
 */
const POLL_MS_LOCAL = 30_000
const POLL_MS_SSH = 5_000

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
let stopChanged: (() => void) | null = null

function pollDelayMs(): number {
  return snapshot.source?.kind === 'ssh' ? POLL_MS_SSH : POLL_MS_LOCAL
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
      ? { kind: 'waiting', timer: window.setTimeout(() => void poll(), pollDelayMs()) }
      : { kind: 'idle' }
}

/** Polls right away, for example after the runs source changed. */
export function refreshRuns(): void {
  if (poller.kind === 'waiting') clearTimeout(poller.timer)
  if (poller.kind === 'polling') return
  void poll()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (listeners.size === 1) {
    stopChanged = window.maru?.runs.onChanged(() => refreshRuns()) ?? null
  }
  if (poller.kind === 'idle') void poll()
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      stopChanged?.()
      stopChanged = null
      if (poller.kind === 'waiting') {
        clearTimeout(poller.timer)
        poller = { kind: 'idle' }
      }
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
