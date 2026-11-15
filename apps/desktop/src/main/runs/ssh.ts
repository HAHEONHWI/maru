import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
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

export function shellQuote(value: string): string {
  return /^[A-Za-z0-9._/=:@%+-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`
}

export function shellJoin(args: readonly string[]): string {
  return args.map(shellQuote).join(' ')
}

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

export type SshResult =
  { readonly ok: true; readonly stdout: string } | { readonly ok: false; readonly problem: string }

/** ssh exits 255 for its own failures; anything else came from the remote command. */
export function describeSshFailure(host: string, code: number | null, stderr: string): string {
  const text = stderr.toLowerCase()
  if (code === null) return `Timed out talking to ${host}.`
  if (code !== 255) return `The command on ${host} failed (exit ${code}).`
  if (text.includes('could not resolve hostname') || text.includes('name or service not known')) {
    return `Could not find the host ${host}. Check the name or your ~/.ssh/config alias.`
  }
  if (text.includes('host key verification failed')) {
    return `${host} is not a known host yet. Connect once with ssh in a terminal to accept its key.`
  }
  if (text.includes('remote host identification has changed')) {
    return `The host key of ${host} changed. Check it in a terminal before connecting.`
  }
  if (text.includes('permission denied')) {
    return `${host} refused the ssh key. Maru needs key-based login without a password prompt.`
  }
  if (
    text.includes('timed out') ||
    text.includes('connection refused') ||
    text.includes('no route to host') ||
    text.includes('network is unreachable')
  ) {
    return `Could not reach ${host}.`
  }
  return `ssh to ${host} failed.`
}

export type SshExec = (command: string, stdin?: string) => Promise<SshResult>

/** Runs one remote shell command. The remote login shell parses `command`. */
export function createSshExec(target: SshTarget, timeoutMs = 15_000): SshExec {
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
        resolve({ ok: false, problem: 'Could not start ssh. Is OpenSSH installed?' })
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        if (!timedOut && code === 0) resolve({ ok: true, stdout })
        else
          resolve({
            ok: false,
            problem: describeSshFailure(target.host, timedOut ? null : code, stderr),
          })
      })
      child.stdin.on('error', () => {})
      child.stdin.end(stdin ?? '')
    })
}

export function sshTmux(exec: SshExec): Tmux {
  return async (args) => {
    const result = await exec(shellJoin(['tmux', ...args]))
    return result.ok ? result : { ok: false }
  }
}

/** The pty command for an interactive client on the remote host. */
export function sshPtyCommand(target: SshTarget, remote: readonly string[]): [string, string[]] {
  return ['ssh', [...sshOptions(target), '-tt', target.host, shellJoin(remote)]]
}
