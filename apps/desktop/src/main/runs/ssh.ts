import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { SshProblem } from '../../shared/runs'
import { shellJoin, type ShellExec } from './shell'
import type { Tmux } from './tmux'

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
    case 'other':
      return `ssh to ${host} failed.`
  }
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
          problem: 'Could not start ssh. Is OpenSSH installed?',
          stdout,
        })
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        if (!timedOut && code === 0) resolve({ ok: true, stdout })
        else
          resolve({
            ok: false,
            problem: describeSshFailure(target.host, timedOut ? null : code, stderr),
            stdout,
          })
      })
      child.stdin.on('error', () => {})
      child.stdin.end(stdin ?? '')
    })
}

export function sshTmux(exec: ShellExec): Tmux {
  return async (args) => {
    const result = await exec(shellJoin(['tmux', ...args]))
    return result.ok ? result : { ok: false }
  }
}

/** The pty command for an interactive client on the remote host. */
export function sshPtyCommand(target: SshTarget, remote: readonly string[]): [string, string[]] {
  return ['ssh', [...sshOptions(target), '-tt', target.host, shellJoin(remote)]]
}
