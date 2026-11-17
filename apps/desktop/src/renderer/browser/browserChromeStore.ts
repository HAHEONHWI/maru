import { useSyncExternalStore } from 'react'
import type { BrowserHistoryEntry } from '../../shared/browser'

/**
 * One history subscription and one default-browser name fetch for the whole
 * renderer (issue #123). Browser panes used to each call historyList +
 * onHistoryChange, multiplying IPC listeners with every browser pane.
 */

export type BrowserChromeSnapshot = {
  readonly history: readonly BrowserHistoryEntry[]
  readonly asideLabel: string
}

let snapshot: BrowserChromeSnapshot = {
  history: [],
  asideLabel: 'Open in browser',
}
const listeners = new Set<() => void>()
let stopHistory: (() => void) | null = null
let started = false

function emit(): void {
  for (const listener of listeners) listener()
}

function ensureStarted(): void {
  if (started) return
  started = true
  const api = window.maru?.browser
  if (!api) return
  void api.historyList().then((history) => {
    snapshot = { ...snapshot, history }
    emit()
  })
  void api.defaultBrowserName().then((name) => {
    snapshot = { ...snapshot, asideLabel: `Open in ${name}` }
    emit()
  })
  stopHistory = api.onHistoryChange((history) => {
    snapshot = { ...snapshot, history }
    emit()
  })
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  ensureStarted()
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      stopHistory?.()
      stopHistory = null
      started = false
    }
  }
}

export function useBrowserChrome(): BrowserChromeSnapshot {
  return useSyncExternalStore(subscribe, () => snapshot)
}

/** Test helper. */
export function resetBrowserChromeStore(): void {
  stopHistory?.()
  stopHistory = null
  started = false
  listeners.clear()
  snapshot = { history: [], asideLabel: 'Open in browser' }
}
