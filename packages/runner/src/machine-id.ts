import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

export type MachineIdSource = {
  readonly platform?: NodeJS.Platform
  readonly run?: (command: string, args: readonly string[]) => Promise<string>
  readonly readText?: (path: string) => Promise<string>
}

const SALT = 'maru-machine-id:'
const COMMAND_TIMEOUT_MS = 5_000
const IOPLATFORM_UUID = /"IOPlatformUUID"\s*=\s*"([0-9A-Fa-f-]{8,64})"/
const MACHINE_GUID = /MachineGuid\s+REG_SZ\s+([0-9A-Fa-f-]{8,64})/
const LINUX_PATHS = ['/etc/machine-id', '/var/lib/dbus/machine-id'] as const

export function hashMachineId(raw: string): string {
  return createHash('sha256').update(`${SALT}${raw.trim().toLowerCase()}`).digest('hex')
}

export async function readMachineId(source: MachineIdSource = {}): Promise<string | null> {
  const platform = source.platform ?? process.platform
  const run = source.run ?? runCommand
  const readText = source.readText ?? ((path: string) => readFile(path, 'utf8'))
  try {
    const raw = await readRaw(platform, run, readText)
    return raw === null ? null : hashMachineId(raw)
  } catch {
    return null
  }
}

async function readRaw(
  platform: NodeJS.Platform,
  run: NonNullable<MachineIdSource['run']>,
  readText: NonNullable<MachineIdSource['readText']>,
): Promise<string | null> {
  if (platform === 'darwin') {
    const out = await run('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'])
    return IOPLATFORM_UUID.exec(out)?.[1] ?? null
  }
  if (platform === 'win32') {
    const out = await run('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'])
    return MACHINE_GUID.exec(out)?.[1] ?? null
  }
  if (platform === 'linux') {
    for (const path of LINUX_PATHS) {
      const raw = await readText(path).then((text) => text.trim(), () => '')
      if (/^[0-9a-fA-F]{16,64}$/.test(raw)) return raw
    }
  }
  return null
}

function runCommand(command: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, [...args], { timeout: COMMAND_TIMEOUT_MS, windowsHide: true }, (error, stdout) => {
      if (error === null) resolve(stdout)
      else reject(new Error(`${command} failed`, { cause: error }))
    })
  })
}
