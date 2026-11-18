import type { BrowserWindow, IpcMain } from 'electron'
import { broadcastToWindows } from '../broadcast'
import { NOTIFICATIONS_CHANNELS, parseNotificationSettings } from '../../shared/notifications'
import type { NotificationSettingsStore } from './settings'

type IpcMainLike = Pick<IpcMain, 'handle' | 'removeHandler'>

export type NotificationsIpcDeps = {
  ipc: IpcMainLike
  store: NotificationSettingsStore
  getWindow: () => BrowserWindow | null
}

/** The main window or a popped-out pane window (ADR 0010), never a browser guest. */
function fromAppWindow(getWindow: () => BrowserWindow | null, sender: unknown): boolean {
  const main = getWindow()
  if (main !== null && !main.isDestroyed() && sender === main.webContents) return true
  try {
    return (sender as { getType?: () => string }).getType?.() === 'window'
  } catch {
    return false
  }
}

export function registerNotificationsIpc({
  ipc,
  store,
  getWindow,
}: NotificationsIpcDeps): () => void {
  ipc.handle(NOTIFICATIONS_CHANNELS.get, () => store.load())
  ipc.handle(NOTIFICATIONS_CHANNELS.save, async (event, raw: unknown) => {
    if (!fromAppWindow(getWindow, event.sender)) throw new Error('Unknown sender.')
    const parsed = parseNotificationSettings(raw)
    if (typeof parsed === 'string') throw new Error(parsed)
    const saved = await store.save(parsed)
    const main = getWindow()
    // Pane windows show the bot menu too, so every window hears about a mute.
    broadcastToWindows(
      NOTIFICATIONS_CHANNELS.changed,
      [saved],
      main && !main.isDestroyed() ? main.webContents : null,
    )
    return saved
  })

  return () => {
    ipc.removeHandler(NOTIFICATIONS_CHANNELS.get)
    ipc.removeHandler(NOTIFICATIONS_CHANNELS.save)
  }
}
