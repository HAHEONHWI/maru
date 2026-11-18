import { useSyncExternalStore } from 'react'

/** How the Worker pane shows a terminal Worker: its conversation, or its live terminal. */
export type WorkerViewMode = 'conversation' | 'terminal'

const KEY = 'maru.worker.view.v1'
const listeners = new Set<() => void>()

function read(): WorkerViewMode {
  try {
    return localStorage.getItem(KEY) === 'terminal' ? 'terminal' : 'conversation'
  } catch {
    return 'conversation'
  }
}

let mode = read()

export function setWorkerViewMode(next: WorkerViewMode): void {
  mode = next
  try {
    localStorage.setItem(KEY, next)
  } catch {
    // The choice still holds for this session.
  }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The person's last choice, remembered across Workers and restarts. */
export function useWorkerViewMode(): WorkerViewMode {
  return useSyncExternalStore(subscribe, () => mode)
}
