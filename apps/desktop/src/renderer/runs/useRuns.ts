import { useEffect, useState, useSyncExternalStore } from 'react'
import type { RunsListing, SessionKey } from '../../shared/runs'

/**
 * Local roots refresh from fs.watch (runs:changed). Polling is a backup and
 * the only path for ssh sources. Idle views keep a longer interval.
 */
const POLL_MS_LOCAL = 30_000
const POLL_MS_SSH = 5_000

export interface RunsSnapshot {
  /** Null until the first answer. A location that could not be read carries its own problem. */
  readonly listing: RunsListing | null
  /** The bridge call itself failed. */
  readonly error: boolean
}

let snapshot: RunsSnapshot = { listing: null, error: false }
const listeners = new Set<() => void>()
let poller: { kind: 'idle' } | { kind: 'polling' } | { kind: 'waiting'; timer: number } = {
  kind: 'idle',
}
let stopChanged: (() => void) | null = null

function pollDelayMs(): number {
  const locations = snapshot.listing?.locations ?? []
  return locations.some((location) => location.kind === 'ssh') ? POLL_MS_SSH : POLL_MS_LOCAL
}

async function poll(): Promise<void> {
  poller = { kind: 'polling' }
  try {
    snapshot = { listing: await window.maru.runs.list(), error: false }
  } catch {
    snapshot = { ...snapshot, error: true }
  }
  for (const listener of listeners) listener()
  poller =
    listeners.size > 0
      ? { kind: 'waiting', timer: window.setTimeout(() => void poll(), pollDelayMs()) }
      : { kind: 'idle' }
}

/** Polls right away, for example after the settings changed or a terminal opened. */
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

let openSession: SessionKey | null = null
const openListeners = new Set<() => void>()

/** The run or terminal the Runs tab shows, shared so the Activity tab can open one. */
export function setOpenSession(key: SessionKey | null): void {
  openSession = key
  for (const listener of openListeners) listener()
}

export function useOpenSession(): SessionKey | null {
  return useSyncExternalStore(
    (listener) => {
      openListeners.add(listener)
      return () => openListeners.delete(listener)
    },
    () => openSession,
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
