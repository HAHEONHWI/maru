import { describe, expect, it } from 'vitest'
import { mainWindowOptions } from './window'

describe('mainWindowOptions', () => {
  const options = mainWindowOptions('/app/out/preload/index.js')

  it('titles the window Maru', () => {
    expect(options.title).toBe('Maru')
  })

  it('isolates and sandboxes the renderer', () => {
    expect(options.webPreferences).toMatchObject({
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    })
  })

  it('loads the given preload script', () => {
    expect(options.webPreferences?.preload).toBe('/app/out/preload/index.js')
  })
})
