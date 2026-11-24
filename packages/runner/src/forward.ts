import { spawn } from 'node:child_process'
import { createConnection, createServer } from 'node:net'
import { sshErrorLine } from './ssh.js'

export type SshForwardStatus =
  | { kind: 'starting' }
  | { kind: 'up'; port: number }
  | { kind: 'down'; reason: string; retryInMs: number }

export type SshForwardOptions = {
  readonly host: string
  readonly port: number
  readonly onStatus: (status: SshForwardStatus) => void
  readonly ssh?: string
  readonly env?: NodeJS.ProcessEnv
  readonly delay?: (attempt: number) => number
}

export type SshForward = { stop(): void }

const BACKOFF_MIN_MS = 1_000
const BACKOFF_MAX_MS = 30_000
const LISTEN_POLL_MS = 100
const STDERR_KEEP = 4_000

export function forwardDelay(attempt: number): number {
  return Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** attempt)
}

export function sshForwardArgs(host: string, local: number, port: number): string[] {
  const options = [
    'BatchMode=yes',
    'ExitOnForwardFailure=yes',
    'ConnectTimeout=8',
    'ServerAliveInterval=15',
    'ServerAliveCountMax=3',
    'ControlMaster=no',
    'ControlPath=none',
  ]
  return [
    '-N',
    ...options.flatMap((option) => ['-o', option]),
    '-L',
    `127.0.0.1:${String(local)}:127.0.0.1:${String(port)}`,
    host,
  ]
}

export function sshForwardFailure(
  host: string,
  code: number | null,
  signal: string | null,
  stderr: string,
): string {
  if (/permission denied \([^)]*(password|keyboard-interactive)/i.test(stderr)) {
    return `ssh to ${host} asks for a password. Set up a key, or use an address.`
  }
  const line = sshErrorLine(stderr)
  if (line) return `ssh to ${host}: ${line}`
  return signal ? `ssh to ${host} stopped (${signal}).` : `ssh to ${host} exited (${String(code)}).`
}

export function freeLocalPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      server.close(() => {
        resolve(port)
      })
    })
  })
}

function accepts(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host: '127.0.0.1', port })
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('error', () => {
      resolve(false)
    })
  })
}

async function waitForListener(port: number, alive: () => boolean): Promise<boolean> {
  while (alive()) {
    if (await accepts(port)) return alive()
    await new Promise((resolve) => setTimeout(resolve, LISTEN_POLL_MS))
  }
  return false
}

/**
 * Keeps `ssh -N -L` running to a Maru Server that listens on loopback on `host`. Each start takes a
 * new free local port and reports it once the port accepts connections; an exit restarts it with
 * back-off.
 */
export function startSshForward(options: SshForwardOptions): SshForward {
  const delay = options.delay ?? forwardDelay
  let stopped = false
  let attempt = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopChild: (() => void) | null = null

  const retry = (reason: string) => {
    const retryInMs = delay(attempt)
    attempt += 1
    options.onStatus({ kind: 'down', reason, retryInMs })
    timer = setTimeout(() => {
      void run()
    }, retryInMs)
  }

  const run = async () => {
    options.onStatus({ kind: 'starting' })
    let local: number
    try {
      local = await freeLocalPort()
    } catch (error) {
      retry(`No free local port: ${error instanceof Error ? error.message : String(error)}`)
      return
    }
    if (stopped) return
    const child = spawn(options.ssh ?? 'ssh', sshForwardArgs(options.host, local, options.port), {
      stdio: ['ignore', 'ignore', 'pipe'],
      env: options.env ?? process.env,
    })
    let stderr = ''
    let ended = false
    const end = (reason: string) => {
      if (ended) return
      ended = true
      stopChild = null
      if (!stopped) retry(reason)
    }
    stopChild = () => {
      child.kill()
    }
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-STDERR_KEEP)
    })
    child.on('error', (error) => {
      end(`Could not start ssh: ${error.message}`)
    })
    child.on('close', (code, signal) => {
      end(sshForwardFailure(options.host, code, signal, stderr))
    })
    if (await waitForListener(local, () => !ended && !stopped)) {
      attempt = 0
      options.onStatus({ kind: 'up', port: local })
    }
  }

  void run()
  return {
    stop() {
      stopped = true
      clearTimeout(timer)
      stopChild?.()
      stopChild = null
    },
  }
}
