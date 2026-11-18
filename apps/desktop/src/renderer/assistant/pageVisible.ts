import { useSyncExternalStore } from 'react'

function subscribe(listener: () => void): () => void {
  document.addEventListener('visibilitychange', listener)
  return () => document.removeEventListener('visibilitychange', listener)
}

const isVisible = () => document.visibilityState !== 'hidden'

/**
 * False while the window is minimised, hidden, or fully covered. Polls that only feed what is on
 * screen stop while it is false and start again, with a fresh read, when the window comes back.
 */
export function usePageVisible(): boolean {
  return useSyncExternalStore(subscribe, isVisible, () => true)
}
