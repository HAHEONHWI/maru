import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRunsSettingsStore, settingsFromEnv } from './settings'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'maru-runs-settings-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(async () => {
  vi.restoreAllMocks()
  await rm(dir, { recursive: true, force: true })
})

describe('settingsFromEnv', () => {
  it('keeps the local source when no host is set', () => {
    expect(settingsFromEnv({})).toEqual({
      settings: { kind: 'local', host: '', session: 'maru-runs', root: '~/.maru/runs' },
      fromEnv: [],
    })
  })

  it('switches to ssh with the remote defaults when MARU_RUNS_HOST is set', () => {
    expect(settingsFromEnv({ MARU_RUNS_HOST: 'test-box' })).toEqual({
      settings: { kind: 'ssh', host: 'test-box', session: 'maru', root: '~/dev/maru-runs' },
      fromEnv: ['MARU_RUNS_HOST'],
    })
    expect(
      settingsFromEnv({ MARU_RUNS_TMUX_SESSION: 'runs', MARU_RUNS_ROOT: '/srv/runs' }).settings,
    ).toMatchObject({ kind: 'local', session: 'runs', root: '/srv/runs' })
  })

  it('ignores an unsafe environment instead of passing it to ssh', () => {
    expect(settingsFromEnv({ MARU_RUNS_HOST: '-oProxyCommand=sh' }).settings.kind).toBe('local')
  })
})

describe('settings store', () => {
  const ssh = { kind: 'ssh', host: 'test-box', session: 'maru', root: '~/dev/maru-runs' } as const

  it('uses the environment until settings are saved, then the saved file', async () => {
    const file = join(dir, 'runs-settings.json')
    const store = createRunsSettingsStore(file, { MARU_RUNS_ROOT: '/srv/runs' })
    expect((await store.load()).settings.root).toBe('/srv/runs')

    await store.save(ssh)

    expect(await store.load()).toEqual({ settings: ssh, fromEnv: [] })
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(ssh)
    expect((await stat(file)).mode & 0o777).toBe(0o600)
  })

  it('falls back to the defaults when the file is broken or unsafe', async () => {
    const file = join(dir, 'runs-settings.json')
    const store = createRunsSettingsStore(file, {})
    await writeFile(file, '{ nope')
    expect((await store.load()).settings.kind).toBe('local')
    await writeFile(file, JSON.stringify({ ...ssh, host: '-oProxyCommand=sh' }))
    expect((await store.load()).settings.kind).toBe('local')
  })
})
