import { dialog, ipcMain, shell, type BrowserWindow } from 'electron'
import type { GatewayMediaResult } from './gateway-media'
import { registerLocalFilesIpc } from './ipc'

export type RegisterLocalFilesDeps = {
  getWindow: () => BrowserWindow | null
  gatewayMedia?: (ref: string) => Promise<GatewayMediaResult>
  serverMedia?: (ref: string) => Promise<GatewayMediaResult>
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
    ...(deps.gatewayMedia ? { gatewayMedia: deps.gatewayMedia } : {}),
    ...(deps.serverMedia ? { serverMedia: deps.serverMedia } : {}),
  })
}

export { createGatewayMediaCache } from './gateway-media'
export { registerLocalFilesIpc } from './ipc'
export { resolveLocalFile, resolveLocalPath } from './paths'
export { readLocalImageBytes } from './image-bytes'
