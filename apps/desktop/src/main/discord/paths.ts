import { tmpdir } from 'node:os'
import { join } from 'node:path'

const SLOT_COUNT = 10

function slots(root: string): string[] {
  const paths: string[] = []
  for (let slot = 0; slot < SLOT_COUNT; slot += 1) paths.push(join(root, `discord-ipc-${slot}`))
  return paths
}

function directory(value: string | undefined, fallback: string): string {
  return value !== undefined && value !== '' ? value : fallback
}

/**
 * Discord's local IPC sockets, slot 0 through 9.
 * macOS uses `$TMPDIR`. Linux uses `$XDG_RUNTIME_DIR` (or the temp dir when that is unset).
 * Windows uses the named pipe.
 */
export function discordIpcPaths(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  if (platform === 'win32') {
    const pipes: string[] = []
    for (let slot = 0; slot < SLOT_COUNT; slot += 1) {
      pipes.push(`\\\\.\\pipe\\discord-ipc-${slot}`)
    }
    return pipes
  }
  if (platform === 'darwin') return slots(directory(env.TMPDIR, tmpdir()))
  return slots(directory(env.XDG_RUNTIME_DIR, tmpdir()))
}
