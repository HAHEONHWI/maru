import { useSyncExternalStore } from 'react'

function subscribe(listener: () => void): () => void {
  document.addEventListener('visibilitychange', listener)
  return () => document.removeEventListener('visibilitychange', listener)
}

const isVisible = () => document.visibilityState !== 'hidden'

export function usePageVisible(): boolean {
  return useSyncExternalStore(subscribe, isVisible, () => true)
}
