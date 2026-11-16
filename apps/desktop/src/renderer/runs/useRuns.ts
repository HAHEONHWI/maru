import { useEffect, useState, useSyncExternalStore } from 'react'
import type { RunsListing, SessionKey } from '../../shared/runs'

/** Polls only while a runs view is mounted, such as the Activity or Runs tab. */
const POLL_MS = 3000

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
      ? { kind: 'waiting', timer: window.setTimeout(() => void poll(), POLL_MS) }
      : { kind: 'idle' }
}

/** Polls right away, for example after the settings changed or a terminal opened. */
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
