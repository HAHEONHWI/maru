import { describe, expect, it } from 'vitest'
import { mainWindowOptions } from './window'

describe('mainWindowOptions', () => {
  const options = mainWindowOptions('/app/out/preload/index.js')

  it('titles the window Maru', () => {
    expect(options.title).toBe('Maru')
  })

  it('isolates and sandboxes the renderer with no other web preferences', () => {
    expect(options.webPreferences).toEqual({
      preload: '/app/out/preload/index.js',
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    })
  })
})
