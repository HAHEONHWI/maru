import { isSshHost } from './runs'

export const SERVER_DEVICE_KINDS = ['primary', 'joined', 'client', 'ssh'] as const

export type ServerDeviceKind = (typeof SERVER_DEVICE_KINDS)[number]

export type ServerDevice = {
  id: string
  kind: ServerDeviceKind
  name: string
  sshAlias: string | null
  pairedAt: string | null
  lastSeenAt: string | null
  self: boolean
}

export type ServerDevicesSnapshot =
  | { state: 'off' }
  | { state: 'loading' }
  | { state: 'offline'; devices: readonly ServerDevice[] | null }
  | { state: 'ready'; devices: readonly ServerDevice[] }
  | { state: 'failed'; error: string }

export const SSH_PROBE_PROBLEMS = [
  'no-ssh',
  'unknown-host',
  'host-key-unknown',
  'host-key-changed',
  'no-key',
  'unreachable',
  'timeout',
  'other',
] as const

export type SshProbeProblem = (typeof SSH_PROBE_PROBLEMS)[number]

export type ServerDeviceAdd = { name: string; host: string }

export type ServerDeviceRename = { id: string; name: string }

export type ServerDeviceResult =
  { ok: true } | { ok: false; error: string; problem: SshProbeProblem | null }

export const SERVER_DEVICES_CHANNELS = {
  snapshot: 'server-devices:snapshot',
  add: 'server-devices:add',
  rename: 'server-devices:rename',
  revoke: 'server-devices:revoke',
  changed: 'server-devices:changed',
} as const

export type ServerDevicesApi = {
  snapshot(): Promise<ServerDevicesSnapshot>
  add(input: ServerDeviceAdd): Promise<ServerDeviceResult>
  rename(input: ServerDeviceRename): Promise<ServerDeviceResult>
  revoke(id: string): Promise<ServerDeviceResult>
  onChange(listener: (snapshot: ServerDevicesSnapshot) => void): () => void
}

export const DEVICE_NAME_MAX = 200

export const DEVICE_KIND_LABEL: Record<ServerDeviceKind, string> = {
  primary: 'Primary',
  joined: 'Joined',
  client: 'App',
  ssh: 'SSH',
}

export type ServerLocation = {
  id: string
  device: string
  kind: 'primary' | 'ssh'
  label: string
}

export function serverLocations(devices: readonly ServerDevice[]): ServerLocation[] {
  return devices.flatMap((device): ServerLocation[] =>
    device.kind === 'primary' || device.kind === 'ssh'
      ? [{ id: `device:${device.id}`, device: device.id, kind: device.kind, label: device.name }]
      : [],
  )
}

export function probeFailure(message: string): { problem: SshProbeProblem | null; error: string } {
  const at = message.indexOf(': ')
  const head = at < 0 ? '' : message.slice(0, at)
  const problem = SSH_PROBE_PROBLEMS.find((candidate) => candidate === head) ?? null
  return problem ? { problem, error: message.slice(at + 2) } : { problem: null, error: message }
}

export function probeFixHint(problem: SshProbeProblem, host: string): string {
  switch (problem) {
    case 'no-key':
      return 'Load a key into the ssh agent on the server host or set IdentityFile for this host there. Maru never asks for or stores a password.'
    case 'host-key-unknown':
      return `Run ssh ${host} once on the server host and accept its host key, then add it again.`
    case 'host-key-changed':
      return 'Make sure the machine is the one you expect, then update known_hosts on the server host.'
    case 'unknown-host':
      return 'Use a name the server host can resolve, or a Host alias from its ~/.ssh/config.'
    case 'unreachable':
    case 'timeout':
      return 'Check that the machine is on, sshd runs there, and the server host can reach it.'
    case 'no-ssh':
      return 'Install the OpenSSH client on the server host.'
    case 'other':
      return `Try ssh ${host} in a terminal on the server host to see what it needs.`
  }
}

function record(raw: unknown): Record<string, unknown> | null {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : null
}

function deviceName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const name = raw.trim()
  return name === '' || name.length > DEVICE_NAME_MAX ? null : name
}

function deviceId(raw: unknown): string | null {
  return typeof raw === 'string' && raw !== '' && raw.length <= 128 ? raw : null
}

export function parseDeviceAdd(raw: unknown): ServerDeviceAdd | null {
  const value = record(raw)
  if (!value || typeof value.host !== 'string') return null
  const host = value.host.trim()
  if (!isSshHost(host)) return null
  const name = value.name === undefined || value.name === '' ? host : deviceName(value.name)
  return name ? { name, host } : null
}

export function parseDeviceRename(raw: unknown): ServerDeviceRename | null {
  const value = record(raw)
  if (!value) return null
  const id = deviceId(value.id)
  const name = deviceName(value.name)
  return id && name ? { id, name } : null
}

export function parseDeviceId(raw: unknown): string | null {
  return deviceId(raw)
}
