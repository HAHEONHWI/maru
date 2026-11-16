import { describe, expect, it } from 'vitest'
import { mainWindowOptions } from './window'

const PRELOAD = '/app/out/preload/index.js'

describe('mainWindowOptions', () => {
  it('titles the window Maru', () => {
    expect(mainWindowOptions(PRELOAD, 'linux').title).toBe('Maru')
  })

  it('isolates and sandboxes the renderer and enables webviewTag for browser panes', () => {
    expect(mainWindowOptions(PRELOAD, 'linux').webPreferences).toEqual({
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
    })
  })

  it('uses a hiddenInset title bar with inset traffic lights on macOS', () => {
    const options = mainWindowOptions(PRELOAD, 'darwin')
    expect(options.titleBarStyle).toBe('hiddenInset')
    expect(options.trafficLightPosition).toEqual({ x: 16, y: 18 })
  })

  it('keeps the normal window frame on Linux and Windows', () => {
    for (const platform of ['linux', 'win32'] as const) {
      const options = mainWindowOptions(PRELOAD, platform)
      expect(options.titleBarStyle).toBeUndefined()
      expect(options.trafficLightPosition).toBeUndefined()
    }
  })
})
