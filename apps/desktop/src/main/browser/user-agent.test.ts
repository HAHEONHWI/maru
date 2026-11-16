import { describe, expect, it } from 'vitest'
import { chromeUserAgent } from './user-agent'

describe('chromeUserAgent', () => {
  it('builds a Chrome UA without Electron in the string', () => {
    const ua = chromeUserAgent('128.0.6613.84', 'darwin')
    expect(ua).toContain('Chrome/128.0.6613.84')
    expect(ua).not.toMatch(/Electron/i)
    expect(ua).toContain('Macintosh')
  })

  it('picks a platform-specific platform token', () => {
    expect(chromeUserAgent('1.0.0', 'win32')).toContain('Windows NT 10.0')
    expect(chromeUserAgent('1.0.0', 'linux')).toContain('X11; Linux')
  })
})
