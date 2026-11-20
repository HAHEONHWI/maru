import { describe, expect, it, vi } from 'vitest'
import { testSshHost, type SshRunner, type SshRunResult } from './candidates.js'

const ran =
  (fields: Partial<SshRunResult>): SshRunner =>
  () =>
    Promise.resolve({
      code: 0,
      stdout: '',
      stderr: '',
      timedOut: false,
      ...fields,
    })

describe('testSshHost', () => {
  const target = { host: 'test-box', socketDir: '/tmp/s' }

  it('logs in once without prompting and reports tmux', async () => {
    const run = vi.fn<SshRunner>(ran({ stdout: 'maru-tmux=1\n' }))
    expect(await testSshHost(target, run)).toEqual({ ok: true, tmux: true })
    const args = run.mock.calls[0]?.[0] ?? []
    expect(args).toContain('BatchMode=yes')
    expect(args.at(-2)).toBe('test-box')
    expect(await testSshHost(target, ran({ stdout: 'maru-tmux=0\n' }))).toEqual({
      ok: true,
      tmux: false,
    })
  })

  it.each([
    ['me@test-box: Permission denied (publickey).', 'no-key', /refused the ssh key/],
    ['Host key verification failed.', 'host-key-unknown', /not a known host/],
    [
      '@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @\nHost key verification failed.',
      'host-key-changed',
      /host key of test-box changed/,
    ],
    [
      'ssh: Could not resolve hostname test-box: Name or service not known',
      'unknown-host',
      /Could not find/,
    ],
    ['ssh: connect to host test-box port 22: Connection refused', 'unreachable', /Could not reach/],
  ])('explains %s', async (stderr, problem, reason) => {
    const result = await testSshHost(target, ran({ code: 255, stderr }))
    expect(result).toMatchObject({ ok: false, problem })
    expect(result.ok ? '' : result.reason).toMatch(reason)
  })

  it('reports a timeout, a missing ssh, and a bad host without running ssh', async () => {
    expect(await testSshHost(target, ran({ code: null, timedOut: true }))).toMatchObject({
      ok: false,
      problem: 'timeout',
    })
    expect(await testSshHost(target, ran({ code: null }))).toMatchObject({
      ok: false,
      problem: 'no-ssh',
    })
    const run = vi.fn<SshRunner>(ran({}))
    expect(await testSshHost({ ...target, host: '-oProxyCommand=x' }, run)).toMatchObject({
      ok: false,
      problem: 'unknown-host',
    })
    expect(run).not.toHaveBeenCalled()
  })
})

