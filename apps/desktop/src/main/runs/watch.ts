import { watch, type FSWatcher } from 'node:fs'

const DEBOUNCE_MS = 250

/**
 * One watcher per runs root. Debounced so a burst of status-file writes
 * becomes a single refresh. Returns a no-op when the folder is missing.
 */
export function watchRunsRoot(root: string, onChange: () => void): () => void {
  let watcher: FSWatcher | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  const fire = () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      onChange()
    }, DEBOUNCE_MS)
  }
  try {
    watcher = watch(root, { persistent: true }, fire)
    watcher.on('error', () => {
      // Directory may disappear; the next settings save recreates the watch.
    })
  } catch {
    return () => {}
  }
  return () => {
    if (timer) clearTimeout(timer)
    watcher?.close()
  }
}
