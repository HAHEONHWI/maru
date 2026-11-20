import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { sshFixHint, type SshProblem } from '../../shared/runs'
import { shellJoin, type ShellExec } from './shell'
import { TMUX_UTF8, type Tmux } from './tmux'

/** One ssh destination. Every process Maru starts for it shares one master connection. */
export interface SshTarget {
  readonly host: string
  /** Directory for the ControlMaster socket, created 0700 by the caller. */
  readonly socketDir: string
}

/** macOS limits a unix socket path to 104 bytes, and ssh adds a suffix while it connects. */
const SOCKET_PATH_MAX = 80
const CONNECT_TIMEOUT_S = 8
const PERSIST_S = 120

/** BatchMode: a missing key fails fast instead of waiting on a prompt nobody can see. */
export function sshOptions(target: SshTarget): string[] {
  const socket = join(
    target.socketDir,
    createHash('sha256').update(target.host).digest('hex').slice(0, 12),
  )
  const multiplex =
    socket.length <= SOCKET_PATH_MAX
      ? ['ControlMaster=auto', `ControlPath=${socket}`, `ControlPersist=${PERSIST_S}`]
      : ['ControlMaster=no', 'ControlPath=none']
  return [
    'BatchMode=yes',
    `ConnectTimeout=${CONNECT_TIMEOUT_S}`,
    'ServerAliveInterval=15',
    'ServerAliveCountMax=2',
    'Compression=yes',
    ...multiplex,
  ].flatMap((option) => ['-o', option])
}

/** ssh exits 255 for its own failures; anything else came from the remote command. */
export function sshProblemOf(code: number | null, stderr: string): SshProblem | 'remote' {
  const text = stderr.toLowerCase()
  if (code === null) return 'timeout'
  if (code !== 255) return 'remote'
  if (text.includes('could not resolve hostname') || text.includes('name or service not known')) {
    return 'unknown-host'
  }
  if (text.includes('remote host identification has changed')) return 'host-key-changed'
  if (text.includes('host key verification failed')) return 'host-key-unknown'
  if (text.includes('permission denied') || text.includes('too many authentication failures')) {
    return 'no-key'
  }
  if (
    text.includes('timed out') ||
    text.includes('connection refused') ||
    text.includes('no route to host') ||
    text.includes('network is unreachable')
  ) {
    return 'unreachable'
  }
  return 'other'
}

export function describeSshFailure(host: string, code: number | null, stderr: string): string {
  switch (sshProblemOf(code, stderr)) {
    case 'timeout':
      return `Timed out talking to ${host}.`
    case 'remote':
      return `The command on ${host} failed (exit ${code}).`
    case 'unknown-host':
      return `Could not find the host ${host}. Check the name or your ~/.ssh/config alias.`
    case 'host-key-unknown':
      return `${host} is not a known host yet. Connect once with ssh in a terminal to accept its key.`
    case 'host-key-changed':
      return `The host key of ${host} changed. Check it in a terminal before connecting.`
    case 'no-key':
      return `${host} refused the ssh key. Maru needs key-based login without a password prompt.`
    case 'unreachable':
      return `Could not reach ${host}.`
    case 'no-ssh':
      return 'Could not start ssh. Is OpenSSH installed?'
    case 'other': {
      const detail = sshErrorLine(stderr)
      return detail ? `ssh to ${host} failed: ${detail}` : `ssh to ${host} failed (exit ${code}).`
    }
  }
}

/** ssh's own last error line, without the `ssh:` prefix, so an unknown failure still says why. */
export function sshErrorLine(stderr: string): string | null {
  const lines = stderr
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !/^warning:/i.test(line))
  const last = lines.at(-1)?.replace(/^ssh:\s*/i, '')
  if (!last) return null
  const sentence = /[.!?]$/.test(last) ? last : `${last}.`
  return sentence.length > 200 ? `${sentence.slice(0, 199)}…` : sentence
}

/** The reason plus what to try next, for places that show one line (Setup check, runs). */
export function describeSshFailureWithFix(
  host: string,
  code: number | null,
  stderr: string,
): string {
  const reason = describeSshFailure(host, code, stderr)
  const problem = sshProblemOf(code, stderr)
  return problem === 'remote' ? reason : `${reason} ${sshFixHint(problem, host)}`
}

/** Runs one remote shell command. The remote login shell parses `command`. */
export function createSshExec(target: SshTarget, timeoutMs = 15_000): ShellExec {
  return (command, stdin) =>
    new Promise((resolve) => {
      const child = spawn('ssh', [...sshOptions(target), target.host, command], {
        stdio: ['pipe', 'pipe', 'pipe'],
      })
      let stdout = ''
      let stderr = ''
      let timedOut = false
      const timer = setTimeout(() => {
        timedOut = true
        child.kill('SIGKILL')
      }, timeoutMs)
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk))
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk))
      child.on('error', () => {
        clearTimeout(timer)
        resolve({
          ok: false,
          problem: `Could not start ssh. Is OpenSSH installed? ${sshFixHint('no-ssh', target.host)}`,
          stdout,
        })
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        if (!timedOut && code === 0) return resolve({ ok: true, stdout })
        const exit = timedOut ? null : code
        const problem = describeSshFailureWithFix(target.host, exit, stderr)
        resolve(
          exit !== null && sshProblemOf(exit, stderr) === 'remote'
            ? { ok: false, problem, stdout, exitCode: exit }
            : { ok: false, problem, stdout },
        )
      })
      child.stdin.on('error', () => {})
      child.stdin.end(stdin ?? '')
    })
}

export function sshTmux(exec: ShellExec): Tmux {
  return async (args) => {
    const result = await exec(shellJoin(['tmux', TMUX_UTF8, ...args]))
    if (result.ok) return result
    return result.exitCode === undefined
      ? { ok: false, error: result.problem, unanswered: true }
      : { ok: false, error: result.problem }
  }
}

/** The pty command for an interactive client on the remote host. */
export function sshPtyCommand(target: SshTarget, remote: readonly string[]): [string, string[]] {
  return ['ssh', [...sshOptions(target), '-tt', target.host, shellJoin(remote)]]
}
