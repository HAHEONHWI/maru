import { describe, expect, it, vi } from 'vitest'
import { isMacAppCodeSigned, macAppBundleFromExecPath, readUpdateEligibility } from './eligibility'

describe('isMacAppCodeSigned', () => {
  it('returns true when codesign verify succeeds', () => {
    const exec = vi.fn()
    expect(isMacAppCodeSigned('/Applications/Maru.app', exec)).toBe(true)
    expect(exec).toHaveBeenCalledWith(
      'codesign',
      ['--verify', '--deep', '--strict', '/Applications/Maru.app'],
      { stdio: 'ignore' },
    )
  })

  it('returns false when codesign verify fails', () => {
    const exec = vi.fn(() => {
      throw new Error('code object is not signed at all')
    })
    expect(isMacAppCodeSigned('/tmp/Maru.app', exec)).toBe(false)
  })
})

describe('macAppBundleFromExecPath', () => {
  it('walks up from Contents/MacOS to the .app bundle', () => {
    expect(macAppBundleFromExecPath('/Applications/Maru.app/Contents/MacOS/Maru')).toBe(
      '/Applications/Maru.app',
    )
  })
})

describe('readUpdateEligibility', () => {
  it('marks a packaged AppImage as eligible on Linux', () => {
    const eligibility = readUpdateEligibility({ isPackaged: true }, 'linux', {
      APPIMAGE: '/home/test/Maru.AppImage',
    })
    expect(eligibility).toEqual({
      isPackaged: true,
      platform: 'linux',
      isCodeSigned: false,
      isAppImage: true,
    })
  })

  it('does not treat unpackaged mac as signed', () => {
    const eligibility = readUpdateEligibility({ isPackaged: false }, 'darwin', {})
    expect(eligibility.isCodeSigned).toBe(false)
    expect(eligibility.isPackaged).toBe(false)
  })
})
