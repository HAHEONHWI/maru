import { ipcMain, shell, type BrowserWindow } from 'electron'
import type { GatewayMediaResult } from './gateway-media'
import { registerLocalFilesIpc } from './ipc'

export type RegisterLocalFilesDeps = {
  getWindow: () => BrowserWindow | null
  gatewayMedia?: (ref: string) => Promise<GatewayMediaResult>
}

export function registerLocalFiles(deps: RegisterLocalFilesDeps): () => void {
  return registerLocalFilesIpc({
    ipc: ipcMain,
    getWindow: deps.getWindow,
    openPath: (path) => shell.openPath(path),
    showItemInFolder: (path) => shell.showItemInFolder(path),
    ...(deps.gatewayMedia ? { gatewayMedia: deps.gatewayMedia } : {}),
  })
}

export { createGatewayMediaCache } from './gateway-media'
export { registerLocalFilesIpc } from './ipc'
export { resolveLocalFile, resolveLocalPath } from './paths'
