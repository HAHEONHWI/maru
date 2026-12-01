import { describe, expect, it, vi } from 'vitest'
import type { RemoteSettings } from './model.js'
import type { RunRecord } from './discovery.js'
import type { ShellExec, ShellResult } from './shell.js'
import {
  createLocalSource,
  createSshSource,
  expandHome,
  localLabel,
  RunsSourceError,
} from './source.js'
import { createFakeTmux } from './test-support.js'

const settings: RemoteSettings = {
  host: 'test-box',
  session: 'maru',
  root: '~/dev/maru-runs',
}

function fakeExec(reply: (command: string) => ShellResult) {
  const calls: { command: string; stdin: string | undefined }[] = []
  const exec: ShellExec = (command, stdin) => {
    calls.push({ command, stdin })
    return Promise.resolve(reply(command))
  }
  return { exec, calls }
}

const b64 = (text: string) => Buffer.from(text).toString('base64')
const listing = [
  'maru-runs 1',
  'W\tmaru\tremote-runs\t0',
  'R\tremote-runs',
  `F\tstarted_at\t${b64('2026-11-15T20:13:00+09:00')}`,
  `L\t${b64('working\n')}`,
  '',
].join('\n')

describe('ssh source', () => {
  it('discovers runs with one ssh call that feeds the script on stdin', async () => {
    const { exec, calls } = fakeExec(() => ({ ok: true, stdout: listing }))
    const source = createSshSource(settings, { socketDir: '/tmp/ssh' }, exec)

    const { records, problem } = await source.list()

    expect(problem).toBeNull()
    expect(records.map((r) => [r.summary.id, r.summary.state, r.summary.lastLine])).toEqual([
      ['remote-runs', 'running', 'working'],
    ])
    expect(calls).toHaveLength(1)
    expect(calls[0]?.command).toBe('sh -s')
    expect(calls[0]?.stdin).toContain(`cd "$HOME"/dev/maru-runs`)
    expect(source.location).toEqual({ id: 'ssh:test-box', kind: 'ssh', label: 'test-box' })
  })

  it('shares one discovery between concurrent lookups and reuses it for a moment', async () => {
    vi.useFakeTimers()
    try {
      const { exec, calls } = fakeExec(() => ({ ok: true, stdout: listing }))
      const source = createSshSource(settings, { socketDir: '/tmp/ssh' }, exec)

      const found = await Promise.all([
        source.find('remote-runs' as never),
        source.find('remote-runs' as never),
        source.list(),
      ])
      expect(found[0]?.summary.id).toBe('remote-runs')
      expect(calls).toHaveLength(1)

      await source.find('remote-runs' as never)
      expect(calls).toHaveLength(1)

      expect(await source.find('other-run' as never)).toBeNull()
      expect(calls).toHaveLength(2)

      vi.advanceTimersByTime(1_000)
      await source.find('remote-runs' as never)
      expect(calls).toHaveLength(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reads again when a run is missing from a discovery that started before the lookup', async () => {
    let started = false
    const { exec, calls } = fakeExec(() => ({
      ok: true,
      stdout: started ? listing : 'maru-runs 1\n',
    }))
    const source = createSshSource(settings, { socketDir: '/tmp/ssh' }, exec)

    const earlier = source.list()
    started = true
    const found = await source.find('remote-runs' as never)

    expect((await earlier).records).toEqual([])
    expect(found?.summary.id).toBe('remote-runs')
    expect(calls).toHaveLength(2)
  })

  it('surfaces ssh failures as the problem, and as an error when looking up one run', async () => {
    const problem = 'test-box refused the ssh key.'
    const { exec } = fakeExec(() => ({ ok: false, problem, stdout: '' }))
    const source = createSshSource(settings, { socketDir: '/tmp/ssh' }, exec)

    expect(await source.list()).toEqual({ records: [], problem })
    await expect(source.find('remote-runs' as never)).rejects.toThrow(RunsSourceError)
  })

  it('runs tmux remotely with quoted arguments and attaches through ssh -tt', async () => {
    const { exec, calls } = fakeExec(() => ({ ok: true, stdout: '' }))
    const source = createSshSource(settings, { socketDir: '/tmp/ssh' }, exec)

    await source.tmux(['send-keys', '-t', '=maru:=remote-runs', 'C-c'])
    const [file, args] = source.ptyCommand(['attach-session', '-f', 'ignore-size,read-only'])

    expect(calls[0]?.command).toBe('tmux -u send-keys -t =maru:=remote-runs C-c')
    expect(file).toBe('ssh')
    expect(args.slice(-3)).toEqual([
      '-tt',
      'test-box',
      "tmux -u attach-session -f 'ignore-size,read-only'",
    ])
    expect(source.closeWindowAfterStop).toBe(false)
  })

  it('carries the host key policy into attach and plain shell commands', () => {
    const { exec } = fakeExec(() => ({ ok: true, stdout: '' }))
    const strict = createSshSource(settings, { socketDir: '/tmp/ssh' }, exec)
    const config = createSshSource(settings, { socketDir: '/tmp/ssh', hostKeys: 'ssh-config' }, exec)

    expect(strict.ptyCommand(['attach-session'])[1]).toContain('StrictHostKeyChecking=yes')
    expect(config.ptyCommand(['attach-session'])[1].join(' ')).not.toContain('StrictHostKeyChecking')
    expect(config.plainShell('~').args.join(' ')).not.toContain('UpdateHostKeys')
  })

  it('reads an ended run’s log and marks a stop in the run directory on the host', async () => {
    const { exec, calls } = fakeExec((command) =>
      command.startsWith('tail')
        ? { ok: true, stdout: `${b64('one\ntwo\n')}\n` }
        : { ok: true, stdout: '' },
    )
    const source = createSshSource(settings, { socketDir: '/tmp/ssh' }, exec)
    const run = { dir: '~/dev/maru-runs/remote-runs' } as RunRecord

    expect(await source.readLog(run)).toBe('one\ntwo\n')
    await source.markStopped(run)

    expect(calls[0]?.command).toContain(`"$HOME"/dev/maru-runs/remote-runs/tty.log`)
    expect(calls[1]?.command).toContain('set -C')
    expect(calls[1]?.command).toContain(`"$HOME"/dev/maru-runs/remote-runs/.stopped`)
  })
})

describe('plain shells', () => {
  it('starts a local login shell in the folder', () => {
    const { tmux } = createFakeTmux()
    const exec: ShellExec = () => Promise.resolve({ ok: true, stdout: '' })
    const source = createLocalSource(
      { session: 'maru-runs', root: '~/.maru/runs' },
      { tmux, exec, shell: '/bin/zsh', home: '/home/test' },
    )
    expect(source.plainShell('~/code')).toEqual({
      file: '/bin/zsh',
      args: ['-l'],
      cwd: '/home/test/code',
    })
    expect(source.plainShell('~').cwd).toBe('/home/test')
  })

  it('starts a remote login shell over ssh -tt after changing folder', () => {
    const { exec } = fakeExec(() => ({ ok: true, stdout: '' }))
    const source = createSshSource(settings, { socketDir: '/tmp/ssh' }, exec)
    const { file, args, cwd } = source.plainShell('~/my app')
    expect([file, cwd]).toEqual(['ssh', undefined])
    expect(args.slice(-3)).toEqual([
      '-tt',
      'test-box',
      `cd "$HOME"/'my app' && exec "\${SHELL:-/bin/sh}" -l`,
    ])
  })

  it('calls this machine This Mac on macOS', () => {
    expect(localLabel('darwin')).toBe('This Mac')
    expect(localLabel('linux')).toBe('This computer')
  })
})

describe('expandHome', () => {
  it('expands only a leading ~/', () => {
    expect(expandHome('~/.maru/runs', '/home/test')).toBe('/home/test/.maru/runs')
    expect(expandHome('/srv/runs', '/home/test')).toBe('/srv/runs')
  })
})
