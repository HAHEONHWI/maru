import type { BrowserWindowConstructorOptions } from 'electron'

export function mainWindowOptions(preload: string): BrowserWindowConstructorOptions {
  return {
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
    },
  }
}
