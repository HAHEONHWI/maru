import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import {
  parseRunsSettings,
  RUNS_DEFAULTS,
  type RunsSettings,
  type RunsSettingsView,
} from '../../shared/runs'

const ENV_KEYS = ['MARU_RUNS_HOST', 'MARU_RUNS_TMUX_SESSION', 'MARU_RUNS_ROOT'] as const

/** The environment sets the defaults. A saved settings file wins over it. */
export function settingsFromEnv(env: NodeJS.ProcessEnv): RunsSettingsView {
  const host = env['MARU_RUNS_HOST']?.trim() ?? ''
  const kind = host ? 'ssh' : 'local'
  const fromEnv = ENV_KEYS.filter((key) => env[key]?.trim())
  const parsed = parseRunsSettings({
    kind,
    host,
    session: env['MARU_RUNS_TMUX_SESSION']?.trim() || RUNS_DEFAULTS[kind].session,
    root: env['MARU_RUNS_ROOT']?.trim() || RUNS_DEFAULTS[kind].root,
  })
  if (typeof parsed !== 'string') return { settings: parsed, fromEnv }
  console.error(`runs: ignoring MARU_RUNS_* environment: ${parsed}`)
  return { settings: { kind: 'local', host: '', ...RUNS_DEFAULTS.local }, fromEnv: [] }
}

export interface RunsSettingsStore {
  load(): Promise<RunsSettingsView>
  save(settings: RunsSettings): Promise<RunsSettingsView>
}

/** Non-secret values only, so a plain JSON file in userData is enough. */
export function createRunsSettingsStore(file: string, env: NodeJS.ProcessEnv): RunsSettingsStore {
  const defaults = settingsFromEnv(env)
  return {
    async load() {
      const raw = await readFile(file, 'utf8').catch(() => null)
      if (raw === null) return defaults
      let parsed: RunsSettings | string
      try {
        parsed = parseRunsSettings(JSON.parse(raw))
      } catch {
        parsed = 'not JSON'
      }
      if (typeof parsed !== 'string') return { settings: parsed, fromEnv: [] }
      console.error(`runs: ignoring ${file}: ${parsed}`)
      return defaults
    },
    async save(settings) {
      await mkdir(dirname(file), { recursive: true, mode: 0o700 })
      const temp = `${file}.${process.pid}.tmp`
      await writeFile(temp, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 })
      await rename(temp, file)
      return { settings, fromEnv: [] }
    },
  }
}
