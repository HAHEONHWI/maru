import { describe, expect, it } from 'vitest'
import {
  applyChromeClientHintHeaders,
  chromeBrandList,
  chromeClientHintHeaders,
  chromeCompatMainWorldScript,
  chromeCompatPreloadSource,
  chromeCompatProfile,
  chromeMajorVersion,
  chromeUserAgent,
  withoutClientHintHeaders,
} from './user-agent'

describe('chromeUserAgent', () => {
  it('builds a Chrome UA without Electron or app tokens', () => {
    const ua = chromeUserAgent('128.0.6613.84', 'darwin')
    expect(ua).toContain('Chrome/128.0.6613.84')
    expect(ua).not.toMatch(/Electron/i)
    expect(ua).not.toMatch(/maru/i)
    expect(ua).toContain('Macintosh')
  })

  it('picks a platform-specific platform token', () => {
    expect(chromeUserAgent('1.0.0', 'win32')).toContain('Windows NT 10.0')
    expect(chromeUserAgent('1.0.0', 'linux')).toContain('X11; Linux')
  })

  it('falls back when the version is empty', () => {
    expect(chromeUserAgent('', 'linux')).toContain('Chrome/0.0.0.0')
  })
})

describe('chrome client-hint builders', () => {
  const version = '130.0.6723.91'

  it('derives the major version for Sec-CH-UA', () => {
    expect(chromeMajorVersion(version)).toBe('130')
  })

  it('lists Google Chrome beside Chromium at the same version', () => {
    const { brands, fullVersionList } = chromeBrandList(version)
    expect(brands).toEqual([
      { brand: 'Chromium', version: '130' },
      { brand: 'Google Chrome', version: '130' },
      { brand: 'Not?A_Brand', version: '99' },
    ])
    expect(fullVersionList).toEqual([
      { brand: 'Chromium', version },
      { brand: 'Google Chrome', version },
      { brand: 'Not?A_Brand', version: '99.0.0.0' },
    ])
  })

  it('builds Sec-CH-UA headers that match the UA Chrome version', () => {
    const headers = chromeClientHintHeaders(version, 'linux', 'x64')
    expect(headers['User-Agent']).toBe(chromeUserAgent(version, 'linux'))
    expect(headers['sec-ch-ua']).toBe(
      `"Chromium";v="130", "Google Chrome";v="130", "Not?A_Brand";v="99"`,
    )
    expect(headers['sec-ch-ua-full-version-list']).toBe(
      `"Chromium";v="${version}", "Google Chrome";v="${version}", "Not?A_Brand";v="99.0.0.0"`,
    )
    expect(headers['sec-ch-ua-mobile']).toBe('?0')
    expect(headers['sec-ch-ua-platform']).toBe('"Linux"')
    expect(headers['sec-ch-ua-arch']).toBe('"x86"')
    expect(headers['sec-ch-ua-bitness']).toBe('"64"')
    expect(headers['sec-ch-ua-full-version']).toBe(`"${version}"`)
    expect(headers['sec-ch-ua-platform-version']).toBe('"6.5.0"')
  })

  it('uses macOS and Windows platform labels', () => {
    expect(chromeClientHintHeaders(version, 'darwin')['sec-ch-ua-platform']).toBe('"macOS"')
    expect(chromeClientHintHeaders(version, 'win32')['sec-ch-ua-platform']).toBe('"Windows"')
  })

  it('maps arm64 to the arm architecture hint', () => {
    expect(chromeClientHintHeaders(version, 'linux', 'arm64')['sec-ch-ua-arch']).toBe('"arm"')
  })

  it('keeps profile brands identical to header brand lists', () => {
    const profile = chromeCompatProfile(version, 'darwin', 'arm64')
    expect(profile.headers['sec-ch-ua']).toContain('"Google Chrome";v="130"')
    expect(profile.brands).toEqual(chromeBrandList(version).brands)
    expect(profile.fullVersionList).toEqual(chromeBrandList(version).fullVersionList)
    expect(profile.userAgent).toBe(profile.headers['User-Agent'])
  })

  it('strips prior UA and Sec-CH-UA headers of any casing before apply', () => {
    const headers: Record<string, string> = {
      'User-Agent': 'Electron',
      'Sec-CH-UA': '"Electron";v="1"',
      'sec-ch-ua-platform': '"Electron"',
      Accept: 'text/html',
    }
    expect(withoutClientHintHeaders(headers)).toEqual({ Accept: 'text/html' })

    const next = applyChromeClientHintHeaders(headers, version, 'linux')
    expect(next['User-Agent']).toContain('Chrome/130.0.6723.91')
    expect(next['sec-ch-ua']).toContain('Google Chrome')
    expect(next['Accept']).toBe('text/html')
    expect(Object.values(next).some((value) => /electron/i.test(value))).toBe(false)
  })
})

describe('chromeCompatMainWorldScript', () => {
  const version = '130.0.6723.91'

  it('embeds matching brands, clears webdriver, and fills window.chrome', () => {
    const script = chromeCompatMainWorldScript(version, 'linux', 'x64')
    expect(script).toContain('Google Chrome')
    expect(script).toContain(version)
    expect(script).toContain('userAgentData')
    expect(script).toContain('webdriver')
    expect(script).toContain('window.chrome')
    expect(script).toContain('getHighEntropyValues')
    expect(script).not.toMatch(/Electron/i)
  })

  it('agrees with the Sec-CH-UA header major and full versions', () => {
    const headers = chromeClientHintHeaders(version, 'win32')
    const script = chromeCompatMainWorldScript(version, 'win32')
    expect(script).toContain('"version":"130"')
    expect(script).toContain(`"version":"${version}"`)
    expect(headers['sec-ch-ua']).toContain('v="130"')
    expect(headers['sec-ch-ua-full-version-list']).toContain(`v="${version}"`)
  })
})

describe('chromeCompatPreloadSource', () => {
  it('loads electron webFrame and injects the main-world script', () => {
    const source = chromeCompatPreloadSource('128.0.6613.84', 'darwin')
    expect(source).toContain("require('electron')")
    expect(source).toContain('webFrame.executeJavaScript')
    expect(source).toContain('Google Chrome')
    expect(source).toContain('128.0.6613.84')
  })
})
