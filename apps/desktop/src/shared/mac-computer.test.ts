import { describe, expect, it } from 'vitest'
import { macBackendFromText, macStatusFromText } from './mac-computer'

const INSTALL =
  'CUA_DRIVER_RS_VERSION=0.62.1 /bin/bash -c "$(curl -fsSL https://cua.ai/driver/install.sh)"'

describe('mac computer status text', () => {
  it('reads the permission fields and drops the rest of the line', () => {
    const text = `${JSON.stringify({
      backend: 'cua-driver',
      cuaDriver: { installed: true, version: '0.62.1', pinned: true, reason: null },
      permissions: { accessibility: 'granted', screenRecording: 'denied' },
      aside: { installed: false, version: null, reason: 'Aside is not installed.' },
      install: INSTALL,
      clipboard: 'secret-phrase',
    })}\nRun cua-driver permissions grant`
    const parsed = macStatusFromText(text)
    expect(parsed?.backend).toBe('cua-driver')
    expect(parsed?.permissions).toEqual({ accessibility: 'granted', screenRecording: 'denied' })
    expect(parsed?.cuaDriver.pinned).toBe(true)
    expect(parsed?.aside.reason).toBe('Aside is not installed.')
    expect(JSON.stringify(parsed)).not.toContain('secret-phrase')
    expect(macBackendFromText('{"backend":"aside"}')).toBe('aside')
    expect(macBackendFromText('{"aside":true}')).toBeNull()
  })
})
