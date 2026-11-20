import { describe, expect, it } from 'vitest'
import { isForeignHost, parseOsc7, remoteShell, sshHost, titleHost } from './remote-shell'

describe('sshHost', () => {
  it.each([
    [['ssh', 'build-box'], 'build-box'],
    [['/usr/bin/ssh', 'test@build-box'], 'build-box'],
    [['ssh', '-p', '22', '-i', 'key', 'user@host', 'cmd'], 'host'],
    [['ssh', '-p22', '-ikey', 'host'], 'host'],
    [['ssh', '-vAp', '2222', 'host', 'ls', '-la'], 'host'],
    [['ssh', '-J', 'jump-box', 'build-box'], 'build-box'],
    [['ssh', '-o', 'ProxyJump=jump-box', '-l', 'test', 'build-box'], 'build-box'],
    [['ssh', '-L', '8080:localhost:80', '-N', 'tunnel-box'], 'tunnel-box'],
    [['ssh', '--', 'build-box'], 'build-box'],
    [['ssh', 'ssh://test@build-box:2222'], 'build-box'],
    [['ssh', 'test@[2001:db8::1]'], '2001:db8::1'],
    [['ssh', 'test@a@build-box'], 'build-box'],
    [['mosh', 'build-box'], 'build-box'],
    [['mosh', '--ssh=ssh -p 2222', '-p', '60001', 'test@build-box', '--', 'tmux'], 'build-box'],
    [['mosh', '--predict', 'always', 'build-box'], 'build-box'],
    [['/usr/bin/perl', '/usr/bin/mosh', 'test@build-box'], 'build-box'],
    [['mosh-client', '-# test@build-box |', '192.0.2.1', '60001'], 'build-box'],
  ])('%j -> %s', (argv, host) => {
    expect(sshHost(argv)).toBe(host)
  })

  it.each([
    [[]],
    [['-bash']],
    [['vim', 'ssh']],
    [['ssh']],
    [['ssh', '-p', '22']],
    [['mosh-client', '192.0.2.1', '60001']],
  ])('%j is not an ssh session', (argv) => {
    expect(sshHost(argv)).toBeNull()
  })
})

describe('parseOsc7', () => {
  it('reads the host and percent-decodes the path', () => {
    expect(parseOsc7('file://build-box/home/test/my%20project')).toEqual({
      host: 'build-box',
      path: '/home/test/my project',
    })
  })

  it('takes a bare path or an empty host', () => {
    expect(parseOsc7('/srv/app')).toEqual({ host: null, path: '/srv/app' })
    expect(parseOsc7('file:///srv/app')).toEqual({ host: null, path: '/srv/app' })
  })

  it('keeps a path that is not valid percent-encoding', () => {
    expect(parseOsc7('file://build-box/100%')).toEqual({ host: 'build-box', path: '/100%' })
  })

  it('ignores other payloads', () => {
    expect(parseOsc7('https://example.com/')).toBeNull()
  })
})

describe('titleHost', () => {
  it('reads user@host titles', () => {
    expect(titleHost('test@build-box: ~/code')).toBe('build-box')
    expect(titleHost('test@build-box')).toBe('build-box')
    expect(titleHost('vim notes.md')).toBeNull()
  })
})

describe('remoteShell', () => {
  it('prefers a remote OSC 7 host and shows its path', () => {
    expect(
      remoteShell('alias', 'test-mac', { host: 'build-box', path: '/srv' }, 'test@other: ~'),
    ).toEqual({ host: 'build-box', cwd: '/srv', shellHost: 'test-mac' })
  })

  it('never shows a path the local shell reported', () => {
    expect(
      remoteShell('build-box', 'test-mac', { host: 'test-mac.local', path: '/Users/test' }, null),
    ).toEqual({ host: 'build-box', cwd: null, shellHost: 'test-mac' })
    expect(remoteShell('build-box', 'test-mac', { host: null, path: '/x' }, null).cwd).toBeNull()
  })

  it('falls back to the title host, then the ssh argument', () => {
    expect(remoteShell('alias', 'test-mac', null, 'test@build-box: ~').host).toBe('build-box')
    expect(remoteShell('alias', 'test-mac', null, 'test@test-mac: ~').host).toBe('alias')
  })

  it('treats localhost as not foreign', () => {
    expect(isForeignHost('localhost', null)).toBe(false)
    expect(isForeignHost('build-box', null)).toBe(true)
  })
})
