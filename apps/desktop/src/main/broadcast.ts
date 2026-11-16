import { BrowserWindow, type WebContents } from 'electron'

/**
 * Send an IPC event to every Maru window. Falls back to a single contents
 * when BrowserWindow.getAllWindows is unavailable (unit tests).
 */
export function broadcastToWindows(
  channel: string,
  args: readonly unknown[],
  fallback?: Pick<WebContents, 'isDestroyed' | 'send'> | null,
): void {
  try {
    if (typeof BrowserWindow?.getAllWindows === 'function') {
      const all = BrowserWindow.getAllWindows()
      if (all.length > 0) {
        for (const window of all) {
          if (!window.isDestroyed()) window.webContents.send(channel, ...args)
        }
        return
      }
    }
  } catch {
    // Unit tests stub electron without BrowserWindow.
  }
  if (!fallback) return
  const destroyed = typeof fallback.isDestroyed === 'function' ? fallback.isDestroyed() : false
  if (!destroyed) fallback.send(channel, ...args)
}
