import { dialog, ipcMain, shell, type BrowserWindow } from 'electron'
import { registerLocalFilesIpc, type MediaResult } from './ipc'

export type RegisterLocalFilesDeps = {
  getWindow: () => BrowserWindow | null
  serverMedia?: (ref: string) => Promise<MediaResult>
}

export function registerLocalFiles(deps: RegisterLocalFilesDeps): () => void {
  return registerLocalFilesIpc({
    ipc: ipcMain,
    getWindow: deps.getWindow,
    openPath: (path) => shell.openPath(path),
    showItemInFolder: (path) => shell.showItemInFolder(path),
    chooseSavePath: async (name) => {
      const window = deps.getWindow()
      const options = { defaultPath: name }
      const result = window
        ? await dialog.showSaveDialog(window, options)
        : await dialog.showSaveDialog(options)
      return result.canceled ? null : (result.filePath ?? null)
    },
    ...(deps.serverMedia ? { serverMedia: deps.serverMedia } : {}),
  })
}

export { registerLocalFilesIpc } from './ipc'
export { resolveLocalFile, resolveLocalPath } from './paths'
export { readLocalImageBytes } from './image-bytes'
