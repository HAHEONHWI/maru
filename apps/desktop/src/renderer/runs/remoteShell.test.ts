import { describe, expect, it } from 'vitest'
import type { RemoteShell } from '../../shared/remote-shell'
import {
  applyOsc,
  createOscScanner,
  HINT_GRACE_MS,
  NO_HINTS,
  nextRemoteState,
  remoteCwd,
  remoteLabel,
  remoteView,
} from './remoteShell'

const SSH: RemoteShell = { host: 'build-box', cwd: null, shellHost: 'test-mac' }

describe('createOscScanner', () => {
  it('finds OSC 7 and title sequences ended by BEL or ST', () => {
    const scan = createOscScanner()
    expect(
      scan('a\x1b]7;file://build-box/srv\x07b\x1b]2;test@build-box: ~\x1b\\c\x1b]8;;x\x07'),
    ).toEqual([
      { code: '7', payload: 'file://build-box/srv' },
      { code: '2', payload: 'test@build-box: ~' },
      { code: '8', payload: ';x' },
    ])
  })

  it('joins a sequence split across chunks', () => {
    const scan = createOscScanner()
    expect(scan('$ \x1b')).toEqual([])
    expect(scan(']7;file://build-box/s')).toEqual([])
    expect(scan('rv\x07$ ')).toEqual([{ code: '7', payload: 'file://build-box/srv' }])
  })

  it('drops a sequence that never ends', () => {
    const scan = createOscScanner()
    scan(`\x1b]7;${'x'.repeat(5000)}`)
    expect(scan('\x1b]7;/srv\x07')).toEqual([{ code: '7', payload: '/srv' }])
  })
})

describe('remoteView', () => {
  const at = 10_000
  const hints = (events: [string, string][], when: number) =>
    applyOsc(
      NO_HINTS,
      events.map(([code, payload]) => ({ code, payload })),
      when,
    )

  it('is nothing while no ssh runs, whatever the shell reported', () => {
    expect(remoteView(null, hints([['7', 'file://build-box/srv']], at))).toBeNull()
  })

  it('shows the remote host and path from OSC 7', () => {
    const state = nextRemoteState(null, SSH, at)
    expect(remoteView(state, hints([['7', 'file://edge-01/home/test/my%20app']], at + 1))).toEqual({
      host: 'edge-01',
      cwd: '/home/test/my app',
      shellHost: 'test-mac',
    })
  })

  it('hides the path without a remote OSC 7', () => {
    const state = nextRemoteState(null, SSH, at)
    expect(remoteView(state, NO_HINTS)).toEqual(SSH)
    expect(remoteView(state, hints([['7', 'file://test-mac/Users/test']], at + 1))).toEqual(SSH)
    expect(remoteView(state, hints([['7', 'file://edge-01/srv']], at - HINT_GRACE_MS - 1))).toEqual(
      SSH,
    )
  })

  it('names the host from the title when OSC 7 is missing', () => {
    const state = nextRemoteState(null, SSH, at)
    expect(remoteView(state, hints([['0', 'test@edge-01: ~']], at))?.host).toBe('edge-01')
  })

  it('keeps when ssh started across updates and forgets it when ssh ends', () => {
    const first = nextRemoteState(null, SSH, at)
    expect(nextRemoteState(first, { ...SSH, host: 'other' }, at + 50)?.since).toBe(at)
    expect(nextRemoteState(first, null, at + 50)).toBeNull()
  })
})

describe('header text', () => {
  it('joins the local label and the host, and never shows the local path over ssh', () => {
    expect(remoteLabel('This computer', SSH)).toBe('This computer → build-box')
    expect(remoteLabel('This computer', null)).toBe('This computer')
    expect(remoteCwd('/Users/test/code', SSH)).toBeNull()
    expect(remoteCwd('/Users/test/code', { ...SSH, cwd: '/srv' })).toBe('/srv')
    expect(remoteCwd('/Users/test/code', null)).toBe('/Users/test/code')
  })
})
