import { describe, expect, it } from 'vitest'
import { hashMachineId, readMachineId } from './machine-id.js'

const MAC_OUT = '  | {\n  |   "IOPlatformUUID" = "11111111-2222-3333-4444-555555555555"\n  | }\n'
const WIN_OUT = '\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Cryptography\n    MachineGuid    REG_SZ    AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE\n'

describe('machine id', () => {
  it('hashes the macOS platform UUID and never returns the raw value', async () => {
    const id = await readMachineId({ platform: 'darwin', run: () => Promise.resolve(MAC_OUT) })
    expect(id).toBe(hashMachineId('11111111-2222-3333-4444-555555555555'))
    expect(id).toMatch(/^[0-9a-f]{64}$/)
    expect(id).not.toContain('11111111')
  })

  it('hashes the Windows MachineGuid, ignoring case', async () => {
    const id = await readMachineId({ platform: 'win32', run: () => Promise.resolve(WIN_OUT) })
    expect(id).toBe(hashMachineId('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'))
  })

  it('reads /etc/machine-id on Linux and falls back to the dbus copy', async () => {
    const first = await readMachineId({ platform: 'linux', readText: () => Promise.resolve('a'.repeat(32) + '\n') })
    expect(first).toBe(hashMachineId('a'.repeat(32)))
    const fallback = await readMachineId({
      platform: 'linux',
      readText: (path) =>
        path === '/etc/machine-id' ? Promise.reject(new Error('missing')) : Promise.resolve('b'.repeat(32)),
    })
    expect(fallback).toBe(hashMachineId('b'.repeat(32)))
  })

  it('gives the same id for the same machine and different ids for two machines', async () => {
    const one = await readMachineId({ platform: 'linux', readText: () => Promise.resolve('c'.repeat(32)) })
    const again = await readMachineId({ platform: 'linux', readText: () => Promise.resolve('c'.repeat(32)) })
    const other = await readMachineId({ platform: 'linux', readText: () => Promise.resolve('d'.repeat(32)) })
    expect(one).toBe(again)
    expect(one).not.toBe(other)
  })

  it('returns null when the platform gives nothing', async () => {
    expect(await readMachineId({ platform: 'darwin', run: () => Promise.resolve('no uuid here') })).toBeNull()
    expect(await readMachineId({ platform: 'darwin', run: () => Promise.reject(new Error('no ioreg')) })).toBeNull()
    expect(await readMachineId({ platform: 'linux', readText: () => Promise.resolve('') })).toBeNull()
    expect(await readMachineId({ platform: 'freebsd' })).toBeNull()
  })
})
