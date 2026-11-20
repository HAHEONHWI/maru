import {
  app,
  BrowserWindow,
  clipboard,
  ClipboardItem,
  ipcMain,
  nativeImage,
  net,
  powerMonitor,
  safeStorage,
  screen,
  session,
  shell,
} from 'electron'
import { resolveCloudflareAccessHeaders } from '@chaeyn/maru-openclaw-bridge/core'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ConnectionState } from '../shared/assistant'
import { gatewayUrlError, type TestResult } from '../shared/connection'
import { describeProblem } from '../shared/problems'
import {
  WINDOW_MATERIAL_CHANNEL,
  isResolvedTheme,
  isWindowMaterial,
} from '../shared/window-material'
import { describeLayoutNotice } from '../shared/workspace-layout'
import { registerCleanupIpc, startCleanupScheduler, createCleanupSettingsStore } from './cleanup'
import { createWorkspacesStore } from '@chaeyn/maru-runner'
import { registerRuns } from './runs'
import { createSetupPrefsStore, registerSetupIpc } from './setup'
import { registerAgentAppearanceIpc } from './agent-appearance/ipc'
import { createAgentAppearanceStore } from './agent-appearance/store'
import { registerBrowser } from './browser'
import { createGatewayMediaCache, readLocalImageBytes, registerLocalFiles } from './local-files'
import { startAssistant } from './assistant/ipc'
import type { AssistantService } from './assistant/service'
import { startApprovals } from './approvals/connect'
import { BUILD_COMMIT } from './build-info'
import {
  boundedSecrets,
  loadConnectionConfig,
  readOpenclawConfig,
  settingsFile,
  type ConnectionConfig,
} from './connection/config'
import { loadDeviceRegistry, type DeviceRegistry } from './connection/device'
import {
  CLIENT_DISPLAY_NAME,
  loadApprovedOperatorScopes,
  openGatewayBridge,
} from './connection/gateway'
import { registerConnectionIpc } from './connection/ipc'
import { createServerAccountsService, maruServerAccountSource } from './server/accounts'
import { registerSubscriptionsIpc } from './server/accounts-ipc'
import { createServerPrefsService, maruServerPrefsSource } from './server/prefs'
import { registerClientPrefsIpc } from './server/prefs-ipc'
import { createServerHandover, maruServerHandoverSource } from './server/handover'
import { withServerBotAppearance } from './server/appearance'
import { createServerSettingsService } from './server/settings'
import { desktopConnectorSignIn } from './server/connector-signin'
import { createServerConnectorsService } from './server/connectors'
import { registerServerConnectorsIpc } from './server/connectors-ipc'
import { registerServerSettingsIpc } from './server/settings-ipc'
import { createServerDevicesService } from './server/devices'
import { registerServerDevicesIpc } from './server/devices-ipc'
import { createServerMedia } from './server/media'
import { createMaruServerService } from './server/service'
import { probeGatewayWithScopeFallback } from './connection/probe'
import { diagnosticsReport } from './diagnostics'
import { createDockBadge } from './dock-badge'
import { APP_NAME, migrateUserData, userDataDir, type Migration } from './identity'
import { createMainLog } from './log'
import { registerClipboardIpc } from './clipboard'
import { registerNotificationsIpc } from './notifications/ipc'
import { createNotificationSettingsStore } from './notifications/settings'
import {
  createPaneWindowManager,
  registerPaneWindowsIpc,
  type PaneWindowManager,
} from './pane-windows'
import { installAppMenu } from './app-menu'
import { applyWindowMaterial, clampWindowBounds, mainWindowOptions } from './window'
import { registerWorkspaceLayoutIpc } from './workspace-layout/ipc'
import { createWorkspaceLayoutStore, type WorkspaceLayoutStore } from './workspace-layout/store'
import {
  createUpdaterService,
  createUpdaterSettingsStore,
  loadElectronAutoUpdater,
  readUpdateEligibility,
  registerUpdaterIpc,
} from './updater'

// Before ready, so menus, notifications, the Keychain, and the data folder all say "Maru".
app.setName(APP_NAME)
// MARU_USER_DATA_DIR keeps a benchmark or test run away from the real settings and Gateway.
const userData = process.env['MARU_USER_DATA_DIR'] || userDataDir(app.getPath('appData'))
app.setPath('userData', userData)

const diagMode = process.argv.includes('--diag')
const measureMemoryPanes = process.argv.includes('--measure-memory-panes')
const measureMemoryMode = process.argv.includes('--measure-memory') || measureMemoryPanes
const measureMemoryActive = process.argv.includes('--measure-memory-active')
const measureMemoryPanesLean = process.argv.includes('--measure-memory-panes-lean')
  ? true
  : process.argv.includes('--measure-memory-panes-unlean')
    ? false
    : undefined

type Gateway = { devices: DeviceRegistry; connection: ConnectionConfig }
let gateway: Gateway | null = null

const secretsInUse = () => {
  const current = gateway?.connection.current()
  return [
    current?.token,
    current?.cloudflareAccess?.clientId,
    current?.cloudflareAccess?.clientSecret,
  ]
}

const log = createMainLog({ dir: join(userData, 'logs'), secrets: secretsInUse })
process.on('unhandledRejection', (error) => log.error('app', 'unhandled rejection', error))

let migration: Migration = { from: null, copied: [] }
try {
  migration = migrateUserData(app.getPath('appData'), userData)
  if (migration.from)
    log.info('app', `copied ${migration.copied.join(', ')} from ${migration.from}`)
} catch (error) {
  log.error('app', 'copying data from the old folder failed', error)
}
log.info(
  'app',
  `start ${APP_NAME} ${app.getVersion()} build ${BUILD_COMMIT} on ${process.platform}-${process.arch}, Electron ${process.versions.electron}${diagMode ? ' (--diag)' : ''}`,
)

let mainWindow: BrowserWindow | null = null
let assistantService: AssistantService | null = null
let layoutStore: WorkspaceLayoutStore | null = null
let paneWindows: PaneWindowManager | null = null
let boundsTimer: ReturnType<typeof setTimeout> | null = null

function workspaceLayoutStore(): WorkspaceLayoutStore {
  layoutStore ??= createWorkspaceLayoutStore(join(userData, 'workspace-layout.json'), (message) =>
    log.warn('workspace-layout', message),
  )
  return layoutStore
}

function paneWindowManager(): PaneWindowManager {
  paneWindows ??= createPaneWindowManager({
    preload: join(__dirname, '../preload/index.js'),
    getMainWindow: () => mainWindow,
    store: workspaceLayoutStore(),
    log: (message) => log.info('pane-windows', message),
  })
  return paneWindows
}

function captureMainWindowBounds(window: BrowserWindow): void {
  const store = layoutStore
  if (!store || window.isDestroyed()) return
  const bounds = window.getBounds()
  const display = screen.getDisplayMatching(bounds)
  void store.setMainWindow({
    bounds: {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
    },
    isMaximized: window.isMaximized(),
    displayId: display.id,
  })
}

function scheduleBoundsSave(window: BrowserWindow): void {
  if (boundsTimer) clearTimeout(boundsTimer)
  boundsTimer = setTimeout(() => {
    boundsTimer = null
    captureMainWindowBounds(window)
  }, 300)
}

async function createMainWindow(): Promise<void> {
  const store = workspaceLayoutStore()
  const loaded = await store.load()
  if (loaded.notice) {
    log.warn('workspace-layout', describeLayoutNotice(loaded.notice))
  }
  const displays = screen.getAllDisplays().map((display) => ({
    id: display.id,
    bounds: display.bounds,
    workArea: display.workArea,
  }))
  const primaryId = screen.getPrimaryDisplay().id
  const clamped = clampWindowBounds(
    loaded.document.mainWindow?.bounds,
    displays,
    loaded.document.mainWindow?.displayId ?? primaryId,
  )
  const window = new BrowserWindow(
    mainWindowOptions(join(__dirname, '../preload/index.js'), process.platform, clamped.bounds),
  )
  if (loaded.document.mainWindow?.isMaximized) window.maximize()
  mainWindow = window
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null
  })

  window.once('ready-to-show', () => {
    window.show()
    // Startup timing for `npm run bench:desktop` and for reports from the packaged app.
    log.info('app', `window shown ${Math.round(process.uptime() * 1000)} ms after launch`)
    // Popped-out windows restore with the main window (spec 0013).
    paneWindowManager().restoreAll(loaded.document.poppedOut)
  })
  window.on('resize', () => scheduleBoundsSave(window))
  window.on('move', () => scheduleBoundsSave(window))
  window.on('close', () => {
    if (boundsTimer) {
      clearTimeout(boundsTimer)
      boundsTimer = null
    }
    captureMainWindowBounds(window)
    // Closing the main window closes its popped-out windows with it.
    paneWindowManager().closeAll()
  })

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https:')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event) => event.preventDefault())

  const workspaces = createWorkspacesStore(
    {
      settings: join(userData, 'workspaces.json'),
      legacy: join(userData, 'runs-settings.json'),
      recent: join(userData, 'workspaces-recent.json'),
    },
    process.env,
  )
  const disposeRuns = registerRuns(window, {
    settings: workspaces,
    log,
    listNodes: () =>
      assistantService
        ? assistantService.listNodes()
        : Promise.reject(new Error('Not connected to the Gateway')),
    gatewayUrl: () => gateway?.connection.current().url ?? null,
    sendCompletion: (input) =>
      assistantService
        ? assistantService.sendCompletionNotice(input)
        : Promise.resolve({ ok: false, error: 'Not connected to the Gateway' }),
  })
  const cleanupSettings = createCleanupSettingsStore(join(userData, 'cleanup-settings.json'))
  const disposeCleanup = registerCleanupIpc({
    window,
    deps: {
      ipcMain,
      cleanupSettings,
      workspaces,
      userData,
    },
  })
  const setupPrefs = createSetupPrefsStore(join(userData, 'setup-check.json'))
  const disposeSetup = registerSetupIpc({
    window,
    deps: {
      ipcMain,
      clipboard,
      workspaces,
      prefs: setupPrefs,
      userData,
    },
  })
  const stopCleanupScheduler = startCleanupScheduler({
    cleanupSettings,
    workspaces,
    onRan: (plan, result) => {
      if (result?.ok) {
        log.info(
          'cleanup',
          `auto-clean removed ${result.removed.length} item(s), ${result.bytes} bytes (scanned ${plan.items.length})`,
        )
      }
    },
  })
  window.on('closed', () => {
    disposeRuns()
    disposeCleanup()
    disposeSetup()
  })
  app.once('before-quit', () => {
    disposeRuns()
    disposeCleanup()
    disposeSetup()
    stopCleanupScheduler()
  })

  const devServerUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devServerUrl) {
    void window.loadURL(devServerUrl)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

async function loadGateway(): Promise<Gateway> {
  const secrets = boundedSecrets(safeStorage)
  const devices = await loadDeviceRegistry({
    file: settingsFile(join(userData, 'gateway-device.json')),
    secrets,
    log: (message) => log.warn('device', message),
  })
  const connection = await loadConnectionConfig({
    file: settingsFile(join(userData, 'gateway-connection.json')),
    secrets,
    env: process.env,
    readOpenclawConfig,
    deviceId: devices.deviceId,
    deviceUnsavedReason: devices.unsavedReason,
    log: (message) => log.warn('connection', message),
  })
  gateway = { devices, connection }
  const config = connection.current()
  log.info(
    'connection',
    `gateway ${config.url} from ${config.source}; token ${config.token ? 'set' : 'not set'}; Cloudflare Access ${config.cloudflareAccess ? 'set' : 'not set'}; device ${devices.deviceId.slice(0, 8)} ${devices.persistent ? 'saved' : `not saved (${devices.unsavedReason ?? 'unknown'})`}`,
  )
  return gateway
}

function logStatus(previous: ConnectionState | null, next: ConnectionState): void {
  if (previous && JSON.stringify(previous) === JSON.stringify(next)) return
  switch (next.kind) {
    case 'reconnecting':
    case 'unavailable':
      log.warn('connection', `${next.kind}: ${describeProblem(next.problem)}`)
      return
    case 'pairing-required':
      log.info('connection', `pairing required, request ${next.requestId ?? 'unknown'}`)
      return
    case 'connected':
      log.info(
        'connection',
        next.scopeUpgrade
          ? `connected to Gateway ${next.serverVersion} with approved scopes; ${next.scopeUpgrade.missingScopes.join(', ') || 'scope'} upgrade pending (request ${next.scopeUpgrade.requestId ?? 'unknown'})`
          : `connected to Gateway ${next.serverVersion}`,
      )
      return
    case 'connecting':
      log.info('connection', 'connecting')
  }
}

function report({ devices, connection }: Gateway, extra: { attempt?: TestResult } = {}): string {
  const view = connection.view()
  return diagnosticsReport({
    app: {
      version: app.getVersion(),
      build: BUILD_COMMIT,
      platform: process.platform,
      arch: process.arch,
      electron: process.versions.electron,
    },
    userData,
    home: homedir(),
    migration,
    connection: {
      url: view.url,
      source: view.source,
      hasToken: view.hasToken,
      hasCfAccess: view.hasCfAccessClientId && view.hasCfAccessClientSecret,
    },
    secureStorage: { available: view.canSaveToken, reason: devices.unsavedReason },
    device: {
      id: devices.deviceId,
      persistent: devices.persistent,
      unsavedReason: devices.unsavedReason,
    },
    ...(extra.attempt ? { attempt: extra.attempt } : { status: view.status }),
    logTail: log.tail(20),
    secrets: secretsInUse(),
  })
}

async function runMeasureMemory(): Promise<void> {
  const { runMeasureMemory: run } = await import('./measure-memory')
  await run({
    ipc: ipcMain,
    active: measureMemoryActive,
    panes: measureMemoryPanes,
    panesLean: measureMemoryPanesLean,
    userData,
    createMainWindow,
    getMainWindow: () => mainWindow,
    layoutStore: workspaceLayoutStore,
    paneWindows: paneWindowManager,
  })
}

/** `Maru --diag`: one connect attempt with the real settings, a report on stdout, then exit. */
async function runDiag(): Promise<void> {
  app.dock?.hide()
  const loaded = await loadGateway()
  const config = loaded.connection.current()
  const urlError = gatewayUrlError(config.url)
  const attempt: TestResult = urlError
    ? { kind: 'invalid', reason: urlError }
    : await probeGatewayWithScopeFallback({
        createFull: () => openGatewayBridge(config, loaded.devices),
        createApproved: (scopes) => openGatewayBridge(config, loaded.devices, { scopes }),
        approvedScopes: loadApprovedOperatorScopes(loaded.devices, config.url),
        deviceId: loaded.devices.deviceId,
      })
  log.info(
    'diag',
    `connect attempt: ${attempt.kind === 'failed' ? describeProblem(attempt.problem) : attempt.kind}`,
  )
  process.stdout.write(`${report(loaded, { attempt })}\n`)
  app.exit(attempt.kind === 'ok' || attempt.kind === 'pairing-required' ? 0 : 1)
}

async function runApp(): Promise<void> {
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) =>
    callback(false),
  )
  const loaded = await loadGateway()
  const { connection, devices } = loaded
  let lastStatus: ConnectionState | null = null
  connection.onViewChange((view) => {
    logStatus(lastStatus, view.status)
    lastStatus = view.status
  })
  const maruServer = createMaruServerService({
    file: settingsFile(join(userData, 'maru-server.json')),
    identity: devices,
    headers: (url) => resolveCloudflareAccessHeaders(url, connection.current().cloudflareAccess),
    fetch: (url, init) => net.fetch(url, init),
    deviceName: CLIENT_DISPLAY_NAME,
    log: (message) => log.info('maru-server', message),
  })
  powerMonitor.on('resume', () => maruServer.wake())
  app.on('will-quit', () => maruServer.stop())
  const serverAccounts = createServerAccountsService({
    sources: [maruServerAccountSource(maruServer)],
    platform: process.platform,
    log: (message) => log.warn('maru-server', message),
  })
  const stopSubscriptionsIpc = registerSubscriptionsIpc({
    ipc: ipcMain,
    service: serverAccounts,
    getWindow: () => mainWindow,
  })
  app.on('will-quit', () => {
    stopSubscriptionsIpc()
    serverAccounts.stop()
  })
  const stopConnectionIpc = registerConnectionIpc({
    ipc: ipcMain,
    connection,
    devices,
    maruServer,
    getWindow: () => mainWindow,
    diagnostics: {
      copy: () => clipboard.writeText(report(loaded)),
      openLogs: async () => {
        const error = await shell.openPath(log.dir)
        if (error) log.warn('app', `could not open the log folder: ${error}`)
      },
    },
  })
  app.on('will-quit', stopConnectionIpc)
  const serverPrefs = createServerPrefsService({
    source: maruServerPrefsSource(maruServer),
    markers: settingsFile(join(userData, 'maru-server-prefs.json')),
    local: createAgentAppearanceStore(join(userData, 'agent-appearance.json')),
    log: (message) => log.warn('maru-server', message),
  })
  const serverHandover = createServerHandover({
    source: maruServerHandoverSource(maruServer),
    records: settingsFile(join(userData, 'maru-server-handover.json')),
    appearance: () => serverPrefs.appearance.load(),
    log: (message) => log.warn('maru-server', message),
  })
  const stopClientPrefsIpc = registerClientPrefsIpc({
    ipc: ipcMain,
    service: serverPrefs,
    handover: serverHandover,
    getWindow: () => mainWindow,
  })
  const botAppearance = withServerBotAppearance({
    store: serverPrefs.appearance,
    roster: () => maruServer.roster(),
    onRoster: (listener) => maruServer.onRoster(listener),
    onAppearance: (listener) => serverPrefs.onAppearance(listener),
  })
  const stopAppearanceIpc = registerAgentAppearanceIpc({
    ipc: ipcMain,
    store: botAppearance.store,
    changes: botAppearance.changes,
    getWindow: () => mainWindow,
  })
  const serverSettings = createServerSettingsService({
    source: maruServerAccountSource(maruServer),
    log: (message) => log.warn('maru-server', message),
  })
  const stopServerSettingsIpc = registerServerSettingsIpc({
    ipc: ipcMain,
    service: serverSettings,
    getWindow: () => mainWindow,
  })
  app.on('will-quit', () => {
    stopServerSettingsIpc()
    serverSettings.stop()
    stopAppearanceIpc()
    stopClientPrefsIpc()
    serverHandover.stop()
    serverPrefs.stop()
  })
  const serverDevices = createServerDevicesService({
    source: maruServerAccountSource(maruServer),
    self: () => maruServer.paired()?.device ?? null,
    log: (message) => log.warn('maru-server', message),
  })
  const stopServerDevicesIpc = registerServerDevicesIpc({
    ipc: ipcMain,
    service: serverDevices,
    getWindow: () => mainWindow,
  })
  app.on('will-quit', () => {
    stopServerDevicesIpc()
    serverDevices.stop()
  })
  const serverConnectors = createServerConnectorsService({
    source: maruServerAccountSource(maruServer),
    signIn: desktopConnectorSignIn({
      open: async (url) => {
        await shell.openExternal(url)
        return true
      },
    }),
    log: (message) => log.warn('maru-server', message),
  })
  const stopServerConnectorsIpc = registerServerConnectorsIpc({
    ipc: ipcMain,
    service: serverConnectors,
    getWindow: () => mainWindow,
  })
  app.on('will-quit', () => {
    stopServerConnectorsIpc()
    serverConnectors.stop()
  })
  const stopLayoutIpc = registerWorkspaceLayoutIpc({
    ipc: ipcMain,
    store: workspaceLayoutStore(),
    getWindow: () => mainWindow,
  })
  app.on('will-quit', stopLayoutIpc)
  const stopPaneWindowsIpc = registerPaneWindowsIpc({
    ipc: ipcMain,
    manager: paneWindowManager(),
    getMainWindow: () => mainWindow,
  })
  app.on('will-quit', () => {
    stopPaneWindowsIpc()
    paneWindowManager().closeAll()
  })
  const stopBrowser = registerBrowser({
    userData,
    getWindow: () => mainWindow,
  })
  app.on('will-quit', stopBrowser)
  const gatewayMedia = createGatewayMediaCache({
    cacheDir: join(userData, 'gateway-media-cache'),
    target: () => {
      const config = connection.current()
      const device = devices
        .forGateway(config.url)
        .hostDeps.loadDeviceAuthToken?.({ deviceId: devices.deviceId, role: 'operator' }) as
        { token: string } | null | undefined
      return {
        url: config.url,
        bearer: config.token ?? device?.token,
        headers: resolveCloudflareAccessHeaders(config.url, config.cloudflareAccess),
      }
    },
    fetch: (url, init) => net.fetch(url, init),
  })
  const serverMedia = createServerMedia({
    cacheDir: join(userData, 'server-media-cache'),
    target: () => maruServer.paired(),
    sign: (text) => devices.sign(text),
    headers: (url) => resolveCloudflareAccessHeaders(url, connection.current().cloudflareAccess),
    fetch: (url, init) => net.fetch(url, init),
  })
  const stopLocalFiles = registerLocalFiles({
    getWindow: () => mainWindow,
    gatewayMedia: (ref) => gatewayMedia.resolve(ref),
    serverMedia: (ref) => serverMedia.resolve(ref),
  })
  app.on('will-quit', stopLocalFiles)
  const notificationSettings = createNotificationSettingsStore(
    join(userData, 'notifications.json'),
    (message) => log.warn('notifications', message),
  )
  await notificationSettings.load()
  const stopNotificationsIpc = registerNotificationsIpc({
    ipc: ipcMain,
    store: notificationSettings,
    getWindow: () => mainWindow,
  })
  app.on('will-quit', stopNotificationsIpc)
  const stopClipboardIpc = registerClipboardIpc({
    ipc: ipcMain,
    clipboard,
    getWindow: () => mainWindow,
    decodeImage: (bytes) => nativeImage.createFromBuffer(bytes),
    writePng: (png) =>
      clipboard.write([
        new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) }),
      ]),
    readImageFile: (raw) =>
      readLocalImageBytes(
        raw,
        (ref) => gatewayMedia.resolve(ref),
        (ref) => serverMedia.resolve(ref),
      ),
  })
  app.on('will-quit', stopClipboardIpc)
  const updaterSettings = createUpdaterSettingsStore(join(userData, 'updater-settings.json'))
  const updaterEligibility = readUpdateEligibility(app, process.platform, process.env)
  const updater = createUpdaterService({
    eligibility: updaterEligibility,
    currentVersion: app.getVersion(),
    settings: updaterSettings,
    createAutoUpdater: loadElectronAutoUpdater,
    log: (message, error) => log.warn('updater', message, error),
  })
  const stopUpdaterIpc = registerUpdaterIpc({
    ipc: ipcMain,
    updater,
    getWindow: () => mainWindow,
  })
  const stopUpdater = updater.start()
  app.on('will-quit', () => {
    stopUpdater()
    stopUpdaterIpc()
  })
  {
    const snap = updater.snapshot()
    const detail =
      snap.status.kind === 'disabled'
        ? `disabled (${snap.status.reason})`
        : snap.allowed
          ? 'enabled'
          : 'disabled'
    log.info('updater', detail)
  }
  installAppMenu({
    platform: process.platform,
    getMainWindow: () => mainWindow,
  })
  ipcMain.handle(WINDOW_MATERIAL_CHANNEL, (_event, material: unknown, theme: unknown) => {
    if (!isWindowMaterial(material) || !isResolvedTheme(theme)) return
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        applyWindowMaterial(window, material, theme, process.platform)
      }
    }
  })
  await createMainWindow()
  const dockBadge = createDockBadge((count) => app.setBadgeCount(count))
  const assistant = startAssistant(() => mainWindow, connection, devices, {
    notificationSettings,
    dockBadge,
    serverRoster: maruServer,
    serverMedia,
    warn: (message) => log.warn('maru-server', message),
  })
  assistantService = assistant
  app.on('before-quit', () => void assistant.close())
  const stopApprovals = startApprovals(
    () => BrowserWindow.getAllWindows()[0] ?? null,
    connection,
    devices,
    dockBadge,
    maruServerAccountSource(maruServer),
  )
  app.on('will-quit', () => void stopApprovals())
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createMainWindow()
  })
}

void app
  .whenReady()
  .then(diagMode ? runDiag : measureMemoryMode ? runMeasureMemory : runApp)
  .catch((error: unknown) => {
    log.error('app', 'startup failed', error)
    if (diagMode || measureMemoryMode) {
      process.stdout.write(
        `startup failed: ${error instanceof Error ? error.message : String(error)}\n`,
      )
      app.exit(2)
    }
  })

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
