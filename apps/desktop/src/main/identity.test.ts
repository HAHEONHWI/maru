import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { APP_NAME, migrateUserData, userDataDir } from './identity'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function appData() {
  const dir = mkdtempSync(join(tmpdir(), 'maru-appdata-'))
  dirs.push(dir)
  return dir
}

function put(path: string, text = '{}') {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}

describe('userDataDir', () => {
  it('is a plain Maru folder under the platform app data folder', () => {
    expect(APP_NAME).toBe('Maru')
    expect(userDataDir('/home/test/.config')).toBe('/home/test/.config/Maru')
  })
})

describe('migrateUserData', () => {
  it('copies Maru files from the old package-named folder and leaves it in place', () => {
    const root = appData()
    const old = join(root, '@chaeyn', 'maru-desktop')
    put(join(old, 'gateway-device.json'), '{"device":1}')
    put(join(old, 'gateway-connection.json'))
    put(join(old, 'runs-settings.json'))
    put(join(old, 'approvals-audit.jsonl'), 'line\n')
    put(join(old, 'audit', 'runs.jsonl'), 'run\n')
    put(join(old, 'logs', 'main.log'), 'old log\n')
    put(join(old, 'Cache', 'data_0'), 'chromium')

    const target = userDataDir(root)
    expect(migrateUserData(root, target)).toEqual({
      from: old,
      copied: [
        'gateway-device.json',
        'gateway-connection.json',
        'runs-settings.json',
        'approvals-audit.jsonl',
        'audit',
        'logs',
      ],
    })
    expect(readFileSync(join(target, 'device.json'), 'utf8')).toBe('{"device":1}')
    expect(readFileSync(join(target, 'connection.json'), 'utf8')).toBe('{}')
    expect(existsSync(join(target, 'gateway-device.json'))).toBe(false)
    expect(existsSync(join(target, 'gateway-connection.json'))).toBe(false)
    expect(readFileSync(join(target, 'audit', 'runs.jsonl'), 'utf8')).toBe('run\n')
    expect(readdirSync(target)).not.toContain('Cache')
    expect(readFileSync(join(old, 'gateway-device.json'), 'utf8')).toBe('{"device":1}')
  })

  it('falls back to the older @maru/desktop folder', () => {
    const root = appData()
    put(join(root, '@maru', 'desktop', 'runs-settings.json'))
    expect(migrateUserData(root, userDataDir(root))).toEqual({
      from: join(root, '@maru', 'desktop'),
      copied: ['runs-settings.json'],
    })
  })

  it('does nothing once the Maru folder holds any Maru file, so it runs once', () => {
    const root = appData()
    put(join(root, '@chaeyn', 'maru-desktop', 'gateway-device.json'), 'old')
    put(join(userDataDir(root), 'gateway-device.json'), 'new')
    expect(migrateUserData(root, userDataDir(root))).toEqual({ from: null, copied: [] })
    expect(readFileSync(join(userDataDir(root), 'device.json'), 'utf8')).toBe('new')
    expect(existsSync(join(userDataDir(root), 'gateway-device.json'))).toBe(false)
  })

  it('does nothing on a fresh install', () => {
    const root = appData()
    expect(migrateUserData(root, userDataDir(root))).toEqual({ from: null, copied: [] })
  })
})
