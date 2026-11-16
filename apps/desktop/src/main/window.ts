import type { BrowserWindowConstructorOptions } from 'electron'

/** Vertically centers the 12px traffic lights in `--size-topbar` (52px). */
const TRAFFIC_LIGHT_POSITION = { x: 16, y: 18 }

export function mainWindowOptions(
  preload: string,
  platform: NodeJS.Platform = process.platform,
): BrowserWindowConstructorOptions {
  const options: BrowserWindowConstructorOptions = {
    title: 'Maru',
    width: 1200,
    height: 800,
    minWidth: 640,
    minHeight: 400,
    show: false,
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Browser panes use <webview>; will-attach-webview hardening is in main/browser.
      webviewTag: true,
    },
  }
  if (platform === 'darwin') {
    options.titleBarStyle = 'hiddenInset'
    options.trafficLightPosition = TRAFFIC_LIGHT_POSITION
  }
  return options
}
