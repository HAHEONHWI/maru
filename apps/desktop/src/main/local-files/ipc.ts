import type { BrowserWindow, IpcMain, WebContents } from 'electron'
import {
  LOCAL_FILE_CHANNELS,
  type LocalFileOpenResult,
  type LocalFileThumbnailResult,
} from '../../shared/local-files'
import { resolveLocalFile, resolveLocalPath } from './paths'

type IpcMainLike = Pick<IpcMain, 'handle' | 'removeHandler'>

export type LocalFilesIpcDeps = {
  ipc: IpcMainLike
  getWindow: () => BrowserWindow | null
  openPath: (path: string) => Promise<string>
  showItemInFolder: (path: string) => void
}

function fromAppWindow(getWindow: () => BrowserWindow | null, sender: WebContents): boolean {
  const window = getWindow()
  if (window && !window.isDestroyed() && sender === window.webContents) return true
  return sender.getType() === 'window'
}

export function registerLocalFilesIpc({
  ipc,
  getWindow,
  openPath,
  showItemInFolder,
}: LocalFilesIpcDeps): () => void {
  ipc.handle(
    LOCAL_FILE_CHANNELS.open,
    async (event, pathRaw: unknown): Promise<LocalFileOpenResult> => {
      if (!fromAppWindow(getWindow, event.sender)) {
        return { ok: false, error: 'Not allowed.' }
      }
      const resolved = resolveLocalFile(pathRaw)
      if (typeof resolved === 'string') return { ok: false, error: resolved }
      try {
        const error = await openPath(resolved.path)
        return error ? { ok: false, error } : { ok: true }
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    },
  )

  ipc.handle(LOCAL_FILE_CHANNELS.reveal, async (event, pathRaw: unknown): Promise<boolean> => {
    if (!fromAppWindow(getWindow, event.sender)) return false
    const resolved = resolveLocalPath(pathRaw)
    if (typeof resolved !== 'string') return false
    try {
      showItemInFolder(resolved)
      return true
    } catch {
      return false
    }
  })

  ipc.handle(
    LOCAL_FILE_CHANNELS.thumbnail,
    async (event, pathRaw: unknown, maxEdge: unknown): Promise<LocalFileThumbnailResult> => {
      if (!fromAppWindow(getWindow, event.sender)) {
        return { ok: false, error: 'Not allowed.' }
      }
      const { createLocalThumbnail } = await import('./thumbnail')
      return createLocalThumbnail(pathRaw, maxEdge)
    },
  )

  return () => {
    ipc.removeHandler(LOCAL_FILE_CHANNELS.open)
    ipc.removeHandler(LOCAL_FILE_CHANNELS.reveal)
    ipc.removeHandler(LOCAL_FILE_CHANNELS.thumbnail)
  }
}
