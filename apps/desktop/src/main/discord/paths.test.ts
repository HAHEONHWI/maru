import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { discordIpcPaths } from './paths'

function slots(root: string): string[] {
  return Array.from({ length: 10 }, (_, slot) => join(root, `discord-ipc-${slot}`))
}

describe('Discord IPC paths', () => {
  it('uses TMPDIR on macOS and XDG_RUNTIME_DIR on Linux, slots 0 through 9', () => {
    expect(discordIpcPaths('darwin', { TMPDIR: '/var/tmp' })).toEqual(slots('/var/tmp'))
    expect(discordIpcPaths('linux', { XDG_RUNTIME_DIR: '/run/user/1000' })).toEqual(
      slots('/run/user/1000'),
    )
  })

  it('falls back to the temp dir and uses a named pipe on Windows', () => {
    expect(discordIpcPaths('linux', {})).toEqual(slots(tmpdir()))
    expect(discordIpcPaths('darwin', {})).toEqual(slots(tmpdir()))
    expect(discordIpcPaths('win32', {})[0]).toBe('\\\\.\\pipe\\discord-ipc-0')
    expect(discordIpcPaths('win32', {})).toHaveLength(10)
  })
})
