import { describe, expect, it } from 'vitest'
import type { RunsSettings } from '../../shared/runs'
import type { RunRecord } from './discovery'
import { createSshSource, expandHome, RunsSourceError } from './source'
import type { SshExec, SshResult } from './ssh'

const settings: RunsSettings = {
  kind: 'ssh',
  host: 'test-box',
  session: 'maru',
  root: '~/dev/maru-runs',
}

function fakeExec(reply: (command: string) => SshResult) {
  const calls: { command: string; stdin: string | undefined }[] = []
  const exec: SshExec = async (command, stdin) => {
    calls.push({ command, stdin })
    return reply(command)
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
    const source = createSshSource(settings, '/tmp/ssh', exec)

    const { records, problem } = await source.list()

    expect(problem).toBeNull()
    expect(records.map((r) => [r.summary.id, r.summary.state, r.summary.lastLine])).toEqual([
      ['remote-runs', 'running', 'working'],
    ])
    expect(calls).toHaveLength(1)
    expect(calls[0]?.command).toBe('sh -s')
    expect(calls[0]?.stdin).toContain(`cd "$HOME"/dev/maru-runs`)
    expect(source.label).toBe('test-box')
  })

  it('surfaces ssh failures as the problem, and as an error when looking up one run', async () => {
    const problem = 'test-box refused the ssh key.'
    const { exec } = fakeExec(() => ({ ok: false, problem }))
    const source = createSshSource(settings, '/tmp/ssh', exec)

    expect(await source.list()).toEqual({ records: [], problem })
    await expect(source.find('remote-runs' as never)).rejects.toThrow(RunsSourceError)
  })

  it('runs tmux remotely with quoted arguments and attaches through ssh -tt', async () => {
    const { exec, calls } = fakeExec(() => ({ ok: true, stdout: '' }))
    const source = createSshSource(settings, '/tmp/ssh', exec)

    await source.tmux(['send-keys', '-t', '=maru:=remote-runs', 'C-c'])
    const [file, args] = source.ptyCommand(['attach-session', '-f', 'ignore-size,read-only'])

    expect(calls[0]?.command).toBe('tmux send-keys -t =maru:=remote-runs C-c')
    expect(file).toBe('ssh')
    expect(args.slice(-3)).toEqual([
      '-tt',
      'test-box',
      "tmux attach-session -f 'ignore-size,read-only'",
    ])
    expect(source.closeWindowAfterStop).toBe(false)
  })

  it('reads an ended run’s log and marks a stop in the run directory on the host', async () => {
    const { exec, calls } = fakeExec((command) =>
      command.startsWith('tail')
        ? { ok: true, stdout: `${b64('one\ntwo\n')}\n` }
        : { ok: true, stdout: '' },
    )
    const source = createSshSource(settings, '/tmp/ssh', exec)
    const run = { dir: '~/dev/maru-runs/remote-runs' } as RunRecord

    expect(await source.readLog(run)).toBe('one\ntwo\n')
    await source.markStopped(run)

    expect(calls[0]?.command).toContain(`"$HOME"/dev/maru-runs/remote-runs/tty.log`)
    expect(calls[1]?.command).toContain('set -C')
    expect(calls[1]?.command).toContain(`"$HOME"/dev/maru-runs/remote-runs/.stopped`)
  })
})

describe('expandHome', () => {
  it('expands only a leading ~/', () => {
    expect(expandHome('~/.maru/runs', '/home/test')).toBe('/home/test/.maru/runs')
    expect(expandHome('/srv/runs', '/home/test')).toBe('/srv/runs')
  })
})
