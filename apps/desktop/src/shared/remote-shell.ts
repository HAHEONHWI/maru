export interface RemoteShell {
  readonly host: string
  readonly cwd: string | null
  readonly shellHost: string | null
}

export interface Osc7 {
  readonly host: string | null
  readonly path: string
}

const SSH_VALUE_FLAGS = new Set('BbcDEeFIiJLlmOoPpQRSWw')
const MOSH_VALUE_OPTIONS = new Set([
  '-p',
  '--port',
  '--ssh',
  '--server',
  '--client',
  '--predict',
  '--family',
  '--bind-server',
  '--experimental-remote-ip',
])
const INTERPRETER = /^(?:perl[\d.]*|python[\d.]*|sh|bash|env)$/

const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1)

function hostOf(destination: string): string | null {
  const url = destination.startsWith('ssh://')
  const bare = url ? destination.slice('ssh://'.length).replace(/\/.*$/, '') : destination
  const host = bare.slice(bare.lastIndexOf('@') + 1)
  if (host.startsWith('[')) return host.slice(1, host.indexOf(']')) || null
  return (url ? host.replace(/:\d*$/, '') : host) || null
}

function sshDestination(args: readonly string[]): string | null {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    if (arg === '--') return args[i + 1] ?? null
    if (!arg.startsWith('-') || arg === '-') return arg
    for (let j = 1; j < arg.length; j++) {
      if (!SSH_VALUE_FLAGS.has(arg[j] ?? '')) continue
      if (j === arg.length - 1) i++
      break
    }
  }
  return null
}

function moshDestination(args: readonly string[]): string | null {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    if (arg === '--') return args[i + 1] ?? null
    if (!arg.startsWith('-') || arg === '-') return arg
    if (MOSH_VALUE_OPTIONS.has(arg)) i++
  }
  return null
}

function moshClientArgs(args: readonly string[]): string[] | null {
  const packed = args[0]
  if (!packed?.startsWith('-#')) return null
  return packed
    .slice(2)
    .replace(/\|\s*$/, '')
    .trim()
    .split(/\s+/)
    .filter((arg) => arg !== '')
}

export function sshHost(argv: readonly string[]): string | null {
  const [first, ...rest] = argv
  if (first === undefined) return null
  const name = basename(first)
  if (INTERPRETER.test(name)) return sshHost(rest)
  const destination =
    name === 'ssh'
      ? sshDestination(rest)
      : name === 'mosh'
        ? moshDestination(rest)
        : name === 'mosh-client'
          ? moshDestination(moshClientArgs(rest) ?? [])
          : null
  return destination === null ? null : hostOf(destination)
}

function decodePath(path: string): string {
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}

export function parseOsc7(payload: string): Osc7 | null {
  if (payload.startsWith('/')) return { host: null, path: decodePath(payload) }
  const match = /^(?:file|kitty-shell-cwd):\/\/([^/]*)(\/.*)?$/.exec(payload)
  if (!match) return null
  return { host: decodePath(match[1] ?? '') || null, path: decodePath(match[2] ?? '/') }
}

export function titleHost(title: string): string | null {
  return /^[\w.-]+@([\w.-]+)(?::|\s|$)/.exec(title.trim())?.[1] ?? null
}

const shortName = (host: string) => host.toLowerCase().split('.')[0] ?? ''

export function isForeignHost(host: string | null, shellHost: string | null): host is string {
  if (!host || host === 'localhost') return false
  return shellHost === null || shortName(host) !== shortName(shellHost)
}

export function remoteShell(
  host: string,
  shellHost: string | null,
  osc7: Osc7 | null,
  title: string | null,
): RemoteShell {
  const named = title === null ? null : titleHost(title)
  if (osc7 && isForeignHost(osc7.host, shellHost))
    return { host: osc7.host, cwd: osc7.path, shellHost }
  return { host: isForeignHost(named, shellHost) ? named : host, cwd: null, shellHost }
}
