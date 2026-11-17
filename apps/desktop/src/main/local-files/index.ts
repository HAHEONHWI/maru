import { ipcMain, shell, type BrowserWindow } from 'electron'
import { registerLocalFilesIpc } from './ipc'

export type RegisterLocalFilesDeps = {
  getWindow: () => BrowserWindow | null
}

export function registerLocalFiles(deps: RegisterLocalFilesDeps): () => void {
  return registerLocalFilesIpc({
    ipc: ipcMain,
    getWindow: deps.getWindow,
    openPath: (path) => shell.openPath(path),
    showItemInFolder: (path) => shell.showItemInFolder(path),
  })
}

export { registerLocalFilesIpc } from './ipc'
export { resolveLocalFile, resolveLocalPath } from './paths'
