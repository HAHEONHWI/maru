import { describe, expect, it } from 'vitest'
import { macAsideFromText, macStatusFromText } from './mac-computer'

describe('mac computer status text', () => {
  it('reads the permission fields and drops the rest of the line', () => {
    const text = `${JSON.stringify({
      agentDesktop: { installed: true, version: '1.3.1', pinned: true },
      permissions: { accessibility: 'granted', screenRecording: 'denied' },
      aside: { installed: false, version: null },
      asideEnabled: false,
      install: 'npm install -g agent-desktop@1.3.1',
      clipboard: 'secret-phrase',
    })}\nRun agent-desktop permissions --guide`
    const parsed = macStatusFromText(text)
    expect(parsed?.permissions).toEqual({ accessibility: 'granted', screenRecording: 'denied' })
    expect(parsed?.asideEnabled).toBe(false)
    expect(JSON.stringify(parsed)).not.toContain('secret-phrase')
    expect(macAsideFromText('{"aside":true}')).toBe(true)
  })
})
