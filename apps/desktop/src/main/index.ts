import { app, BrowserWindow, session, shell } from 'electron'
import { join } from 'node:path'
import { registerRuns } from './runs'
import { startAssistant } from './assistant/ipc'
import { startApprovals } from './approvals/connect'
import { mainWindowOptions } from './window'

let mainWindow: BrowserWindow | null = null

function createMainWindow(): void {
  const window = new BrowserWindow(mainWindowOptions(join(__dirname, '../preload/index.js')))
  mainWindow = window
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null
  })

  window.once('ready-to-show', () => window.show())

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https:')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event) => event.preventDefault())

  const disposeRuns = registerRuns(window)
  window.on('closed', disposeRuns)
  app.once('before-quit', disposeRuns)

  const devServerUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devServerUrl) {
    void window.loadURL(devServerUrl)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

void app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) =>
    callback(false),
  )
  createMainWindow()
  const assistant = startAssistant(() => mainWindow)
  app.on('before-quit', () => void assistant.close())
  const stopApprovals = startApprovals(() => BrowserWindow.getAllWindows()[0] ?? null)
  app.on('will-quit', () => void stopApprovals())
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
