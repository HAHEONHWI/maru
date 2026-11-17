import { app, ipcMain, session, shell, type BrowserWindow } from 'electron'
import { join } from 'node:path'
import { createBrowserHistoryStore } from './history'
import { registerBrowserIpc } from './ipc'
import { configureBrowserPartition } from './partition'

export type RegisterBrowserDeps = {
  userData: string
  getWindow: () => BrowserWindow | null
  chromeVersion?: string
}

/**
 * Configure the browser partition and IPC. Call once after `app.whenReady`,
 * before creating windows that may host a `<webview>`.
 */
export function registerBrowser(deps: RegisterBrowserDeps): () => void {
  const partition = configureBrowserPartition({
    session,
    app,
    chromeVersion: deps.chromeVersion ?? process.versions.chrome,
    sendToHost: (host, channel, payload) => {
      if (!host.isDestroyed()) host.send(channel, payload)
    },
  })

  const onCreated = partition.onWebContentsCreated
  app.on('web-contents-created', onCreated)

  const store = createBrowserHistoryStore(join(deps.userData, 'browser-history.json'))
  const stopIpc = registerBrowserIpc({
    ipc: ipcMain,
    store,
    getWindow: deps.getWindow,
    openExternal: (url) => shell.openExternal(url),
    showItemInFolder: (path) => shell.showItemInFolder(path),
  })

  return () => {
    app.removeListener('web-contents-created', onCreated)
    partition.dispose()
    stopIpc()
  }
}

export { createBrowserHistoryStore } from './history'
export { configureBrowserPartition, hardenWillAttach } from './partition'
export { matchBrowserAppShortcut } from './shortcuts'
export { chromeClientHintHeaders, chromeCompatProfile, chromeUserAgent } from './user-agent'
