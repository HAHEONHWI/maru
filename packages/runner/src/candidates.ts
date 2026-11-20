import { isSshHost, type HostTestResult } from './model.js'
import { describeSshFailure, sshOptions, sshProblemOf, type SshTarget } from './ssh.js'

export interface SshRunResult {
  
  readonly code: number | null
  readonly stdout: string
  readonly stderr: string
  readonly timedOut: boolean
}

export type SshRunner = (args: readonly string[]) => Promise<SshRunResult>


const PROBE = 'command -v tmux >/dev/null 2>&1 && echo maru-tmux=1 || echo maru-tmux=0'





export async function testSshHost(target: SshTarget, run: SshRunner): Promise<HostTestResult> {
  if (!isSshHost(target.host)) {
    return {
      ok: false,
      problem: 'unknown-host',
      reason: 'Enter an ssh host or alias, such as home-server or me@home-server.',
    }
  }
  const result = await run([...sshOptions(target), target.host, PROBE])
  if (!result.timedOut && result.code === 0) {
    return { ok: true, tmux: result.stdout.includes('maru-tmux=1') }
  }
  if (!result.timedOut && result.code === null) {
    return { ok: false, problem: 'no-ssh', reason: 'Could not start ssh. Is OpenSSH installed?' }
  }
  const code = result.timedOut ? null : result.code
  const problem = sshProblemOf(code, result.stderr)
  const reason = describeSshFailure(target.host, code, result.stderr)
  return { ok: false, problem: problem === 'remote' ? 'other' : problem, reason }
}
