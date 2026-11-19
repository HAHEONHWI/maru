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
  /**
   * Sessions this window just opened that `listing` cannot know about yet: it was read before
   * they existed. Their panes attach instead of reading their absence as "ended".
   */
  readonly opening: ReadonlySet<SessionKey>
}

const NONE: ReadonlySet<SessionKey> = new Set()
let snapshot: RunsSnapshot = { listing: null, error: false, opening: NONE }
const listeners = new Set<() => void>()
let poller: { kind: 'idle' } | { kind: 'polling' } | { kind: 'waiting'; timer: number } = {
  kind: 'idle',
}
/** A refresh asked for while a poll was out: that poll may have read the list too early. */
let pollAgain = false
/** Counts started polls. */
let pollSeq = 0
/** Session key -> the last poll that started before it was opened. */
const openedAfterPoll = new Map<SessionKey, number>()
let stopChanged: (() => void) | null = null

function openingKeys(): ReadonlySet<SessionKey> {
  return openedAfterPoll.size === 0 ? NONE : new Set(openedAfterPoll.keys())
}

function notify(): void {
  for (const listener of listeners) listener()
}

function pollDelayMs(): number {
  const locations = snapshot.listing?.locations ?? []
  return locations.some((location) => location.kind === 'ssh') ? POLL_MS_SSH : POLL_MS_LOCAL
}

async function poll(): Promise<void> {
  poller = { kind: 'polling' }
  pollAgain = false
  const seq = ++pollSeq
  try {
    const listing = await window.maru.runs.list()
    // This listing was read after these sessions opened, so it is the truth about them.
    for (const [key, before] of openedAfterPoll) if (before < seq) openedAfterPoll.delete(key)
    snapshot = { listing, error: false, opening: openingKeys() }
  } catch {
    snapshot = { ...snapshot, error: true }
  }
  notify()
  if (pollAgain) {
    void poll()
    return
  }
  poller =
    listeners.size > 0
      ? { kind: 'waiting', timer: window.setTimeout(() => void poll(), pollDelayMs()) }
      : { kind: 'idle' }
}

/** Polls right away, for example after the settings changed or a terminal opened. */
export function refreshRuns(): void {
  if (poller.kind === 'waiting') clearTimeout(poller.timer)
  if (poller.kind === 'polling') {
    // The poll in flight may have read the list before the change; read it again after.
    pollAgain = true
    return
  }
  void poll()
}

/**
 * Call when this window opened a terminal or started a run. Until a listing read after this
 * arrives, the session counts as opening, not ended, and the listing refreshes.
 */
export function sessionOpened(key: SessionKey): void {
  openedAfterPoll.set(key, pollSeq)
  snapshot = { ...snapshot, opening: openingKeys() }
  notify()
  refreshRuns()
}

/** Test-only: back to the state before the first subscriber. */
export function resetRunsForTests(): void {
  if (poller.kind === 'waiting') clearTimeout(poller.timer)
  poller = { kind: 'idle' }
  pollAgain = false
  pollSeq = 0
  openedAfterPoll.clear()
  snapshot = { listing: null, error: false, opening: NONE }
  listeners.clear()
  stopChanged?.()
  stopChanged = null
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

export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])
  return now
}
