import { describe, expect, it } from 'vitest'
import { clampWindowBounds, mainWindowOptions } from './window'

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

  it('applies restored bounds when provided', () => {
    const options = mainWindowOptions(PRELOAD, 'linux', {
      x: 80,
      y: 40,
      width: 1400,
      height: 900,
    })
    expect(options).toMatchObject({ x: 80, y: 40, width: 1400, height: 900 })
  })
})

describe('clampWindowBounds', () => {
  const displays = [
    {
      id: 1,
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      workArea: { x: 0, y: 25, width: 1920, height: 1055 },
    },
    {
      id: 2,
      bounds: { x: 1920, y: 0, width: 1440, height: 900 },
      workArea: { x: 1920, y: 0, width: 1440, height: 900 },
    },
  ]

  it('returns the default size on the primary display when nothing was saved', () => {
    expect(clampWindowBounds(null, displays, 1)).toEqual({
      bounds: { x: 0, y: 25, width: 1200, height: 800 },
      displayId: 1,
    })
  })

  it('keeps bounds on the saved display', () => {
    expect(clampWindowBounds({ x: 2000, y: 40, width: 800, height: 600 }, displays, 2)).toEqual({
      bounds: { x: 2000, y: 40, width: 800, height: 600 },
      displayId: 2,
    })
  })

  it('pulls an off-screen window onto a connected display', () => {
    const clamped = clampWindowBounds({ x: -4000, y: -2000, width: 900, height: 700 }, displays, 1)
    expect(clamped.displayId).toBe(1)
    expect(clamped.bounds.x).toBeGreaterThanOrEqual(0)
    expect(clamped.bounds.y).toBeGreaterThanOrEqual(25)
    expect(clamped.bounds.width).toBe(900)
    expect(clamped.bounds.height).toBe(700)
  })
})
