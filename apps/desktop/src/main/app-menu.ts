import { BrowserWindow, Menu, type MenuItemConstructorOptions } from 'electron'
import { APP_MENU_CHANNELS, type AppMenuAction } from '../shared/app-menu'
import { APP_NAME } from './identity'

export type AppMenuDeps = {
  readonly platform: NodeJS.Platform
  readonly getMainWindow: () => BrowserWindow | null
}

/**
 * Accelerators shown in the File menu and registered with the OS so they
 * still fire while a browser guest (webview) has focus (#191).
 */
export function newTabAccelerator(_platform: NodeJS.Platform): string {
  return 'CmdOrCtrl+T'
}

export function closeTabAccelerator(platform: NodeJS.Platform): string {
  return platform === 'darwin' ? 'Cmd+W' : 'Ctrl+Shift+W'
}

export function reopenClosedTabAccelerator(): string {
  return 'CmdOrCtrl+Shift+T'
}

export function nextTabAccelerator(platform: NodeJS.Platform): string {
  return platform === 'darwin' ? 'Cmd+Shift+]' : 'Ctrl+Tab'
}

export function previousTabAccelerator(platform: NodeJS.Platform): string {
  return platform === 'darwin' ? 'Cmd+Shift+[' : 'Ctrl+Shift+Tab'
}

export function settingsAccelerator(): string {
  return 'CmdOrCtrl+,'
}

function asBrowserWindow(window: unknown): BrowserWindow | null {
  if (!window || typeof window !== 'object') return null
  if (!('webContents' in window)) return null
  return window as BrowserWindow
}

function sendMenuAction(
  action: AppMenuAction,
  browserWindow: unknown,
  getMainWindow: () => BrowserWindow | null,
): void {
  if (action === 'new-tab' || action === 'reopen-closed-tab' || action === 'settings') {
    const main = getMainWindow()
    if (!main || main.isDestroyed()) return
    if (!main.isFocused()) main.focus()
    main.webContents.send(APP_MENU_CHANNELS.action, action)
    return
  }

  const target =
    asBrowserWindow(browserWindow) ?? BrowserWindow.getFocusedWindow() ?? getMainWindow()
  if (!target || target.isDestroyed()) return
  target.webContents.send(APP_MENU_CHANNELS.action, action)
}

export function buildAppMenuTemplate(deps: AppMenuDeps): MenuItemConstructorOptions[] {
  const { platform, getMainWindow } = deps
  const settingsItem: MenuItemConstructorOptions = {
    label: 'Settings…',
    accelerator: settingsAccelerator(),
    click: (_item, browserWindow) =>
      sendMenuAction('settings', browserWindow ?? undefined, getMainWindow),
  }
  const fileSubmenu: MenuItemConstructorOptions[] = [
    {
      label: 'New Tab',
      accelerator: newTabAccelerator(platform),
      click: (_item, browserWindow) =>
        sendMenuAction('new-tab', browserWindow ?? undefined, getMainWindow),
    },
    {
      label: 'Close Tab',
      accelerator: closeTabAccelerator(platform),
      click: (_item, browserWindow) =>
        sendMenuAction('close-tab', browserWindow ?? undefined, getMainWindow),
    },
    {
      label: 'Reopen Closed Tab',
      accelerator: reopenClosedTabAccelerator(),
      click: (_item, browserWindow) =>
        sendMenuAction('reopen-closed-tab', browserWindow ?? undefined, getMainWindow),
    },
  ]
  if (platform !== 'darwin') fileSubmenu.push({ type: 'separator' }, settingsItem)

  const template: MenuItemConstructorOptions[] = []

  if (platform === 'darwin') {
    template.push({
      label: APP_NAME,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        settingsItem,
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    })
  }

  template.push({ label: 'File', submenu: fileSubmenu })

  template.push({
    label: 'Edit',
    submenu: [
      { role: 'undo' },
      { role: 'redo' },
      { type: 'separator' },
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      { role: 'selectAll' },
    ],
  })

  const tabItems: MenuItemConstructorOptions[] = [
    {
      label: 'Show Next Tab',
      accelerator: nextTabAccelerator(platform),
      click: (_item, browserWindow) =>
        sendMenuAction('next-tab', browserWindow ?? undefined, getMainWindow),
    },
    {
      label: 'Show Previous Tab',
      accelerator: previousTabAccelerator(platform),
      click: (_item, browserWindow) =>
        sendMenuAction('previous-tab', browserWindow ?? undefined, getMainWindow),
    },
    { type: 'separator' },
  ]

  template.push({
    label: 'Window',
    submenu:
      platform === 'darwin'
        ? [
            ...tabItems,
            { role: 'minimize' },
            { role: 'zoom' },
            { type: 'separator' },
            { role: 'front' },
          ]
        : [...tabItems, { role: 'minimize' }, { role: 'close' }],
  })

  return template
}

export function installAppMenu(deps: AppMenuDeps): void {
  Menu.setApplicationMenu(Menu.buildFromTemplate(buildAppMenuTemplate(deps)))
}
