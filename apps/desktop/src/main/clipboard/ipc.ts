import type { BrowserWindow, Clipboard, IpcMain } from 'electron'
import { CLIPBOARD_CHANNELS, CLIPBOARD_MAX_CHARS } from '../../shared/clipboard'

type IpcMainLike = Pick<IpcMain, 'handle' | 'removeHandler'>

export type ClipboardIpcDeps = {
  readonly ipc: IpcMainLike
  readonly clipboard: Pick<Clipboard, 'writeText' | 'readText'>
  readonly getWindow: () => BrowserWindow | null
}

/** The main window or a popped-out pane window, never a browser guest. */
function fromAppWindow(getWindow: () => BrowserWindow | null, sender: unknown): boolean {
  const main = getWindow()
  if (main !== null && !main.isDestroyed() && sender === main.webContents) return true
  try {
    return (sender as { getType?: () => string }).getType?.() === 'window'
  } catch {
    return false
  }
}

export function registerClipboardIpc({ ipc, clipboard, getWindow }: ClipboardIpcDeps): () => void {
  ipc.handle(CLIPBOARD_CHANNELS.writeText, (event, raw: unknown) => {
    if (!fromAppWindow(getWindow, event.sender)) throw new Error('Unknown sender.')
    if (typeof raw !== 'string' || raw.length > CLIPBOARD_MAX_CHARS) {
      throw new Error('Invalid copy')
    }
    clipboard.writeText(raw)
  })

  ipc.handle(CLIPBOARD_CHANNELS.readText, (event) => {
    if (!fromAppWindow(getWindow, event.sender)) throw new Error('Unknown sender.')
    return clipboard.readText()
  })

  return () => {
    ipc.removeHandler(CLIPBOARD_CHANNELS.writeText)
    ipc.removeHandler(CLIPBOARD_CHANNELS.readText)
  }
}
