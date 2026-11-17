import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import {
  LOCAL_LOCATION,
  NOTIFY_DEFAULTS,
  PLACE_DEFAULTS,
  RECENT_FOLDERS_MAX,
  parseAbsolutePath,
  parseWorkspacesSettings,
  sshLocation,
  type LocationId,
  type WorkspacesSettings,
} from '../../shared/runs'

const ENV_KEYS = ['MARU_RUNS_HOST', 'MARU_RUNS_TMUX_SESSION', 'MARU_RUNS_ROOT'] as const

export interface StoredWorkspaces {
  readonly settings: WorkspacesSettings
  /** Newest first, per location. */
  readonly recentFolders: Readonly<Record<string, readonly string[]>>
  readonly fromEnv: readonly string[]
}

const LOCAL_ONLY: WorkspacesSettings = {
  local: PLACE_DEFAULTS.local,
  remotes: [],
  defaultLocation: LOCAL_LOCATION,
  ...NOTIFY_DEFAULTS,
}

/**
 * `MARU_RUNS_HOST` used to switch the one runs source to ssh. Now it adds
 * that host next to this computer and makes it the default, and the session
 * and root variables describe it.
 */
export function settingsFromEnv(env: NodeJS.ProcessEnv): StoredWorkspaces {
  const host = env['MARU_RUNS_HOST']?.trim() ?? ''
  const kind = host ? 'ssh' : 'local'
  const place = {
    session: env['MARU_RUNS_TMUX_SESSION']?.trim() || PLACE_DEFAULTS[kind].session,
    root: env['MARU_RUNS_ROOT']?.trim() || PLACE_DEFAULTS[kind].root,
  }
  const fromEnv = ENV_KEYS.filter((key) => env[key]?.trim())
  const parsed = parseWorkspacesSettings(
    host
      ? {
          local: PLACE_DEFAULTS.local,
          remotes: [{ host, ...place }],
          defaultLocation: `ssh:${host}`,
        }
      : { local: place, remotes: [], defaultLocation: LOCAL_LOCATION },
  )
  if (typeof parsed !== 'string') return { settings: parsed, recentFolders: {}, fromEnv }
  console.error(`runs: ignoring MARU_RUNS_* environment: ${parsed}`)
  return { settings: LOCAL_ONLY, recentFolders: {}, fromEnv: [] }
}

/** The settings file before locations: one source, this computer or one ssh host. */
export function migrateSingleSource(raw: unknown): WorkspacesSettings | string {
  if (typeof raw !== 'object' || raw === null) return 'Settings are missing.'
  const { kind, host, session, root } = raw as Record<string, unknown>
  if (kind === 'ssh') {
    return parseWorkspacesSettings({
      local: PLACE_DEFAULTS.local,
      remotes: [{ host, session, root }],
      defaultLocation: typeof host === 'string' ? `ssh:${host.trim()}` : null,
    })
  }
  if (kind === 'local') {
    return parseWorkspacesSettings({
      local: { session, root },
      remotes: [],
      defaultLocation: LOCAL_LOCATION,
    })
  }
  return 'Choose where runs live.'
}

function parseRecent(raw: unknown, settings: WorkspacesSettings): Record<string, string[]> {
  if (typeof raw !== 'object' || raw === null) return {}
  const known = new Set<string>([
    LOCAL_LOCATION,
    ...settings.remotes.map((remote) => sshLocation(remote.host)),
  ])
  const result: Record<string, string[]> = {}
  for (const [location, folders] of Object.entries(raw as Record<string, unknown>)) {
    if (!known.has(location) || !Array.isArray(folders)) continue
    const valid = folders.flatMap((folder) => parseAbsolutePath(folder) ?? [])
    result[location] = [...new Set(valid)].slice(0, RECENT_FOLDERS_MAX)
  }
  return result
}

export interface WorkspacesStore {
  load(): Promise<StoredWorkspaces>
  save(settings: WorkspacesSettings): Promise<StoredWorkspaces>
  /** Moves `folder` to the front of the location's recent folders. */
  remember(location: LocationId, folder: string): Promise<void>
}

export interface WorkspacesFiles {
  readonly settings: string
  /** The single-source file from before locations, read until settings are saved. */
  readonly legacy: string
  /** Kept apart, so remembering a folder never freezes the environment defaults. */
  readonly recent: string
}

async function readJson(path: string): Promise<unknown> {
  const raw = await readFile(path, 'utf8').catch(() => null)
  if (raw === null) return undefined
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return null
  }
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temp = `${path}.${process.pid}.tmp`
  await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
  await rename(temp, path)
}

/** Non-secret values only, so plain JSON files in userData are enough. */
export function createWorkspacesStore(
  files: WorkspacesFiles,
  env: NodeJS.ProcessEnv,
): WorkspacesStore {
  let recentWrites: Promise<unknown> = Promise.resolve()

  async function loadSettings(): Promise<Omit<StoredWorkspaces, 'recentFolders'>> {
    const current = await readJson(files.settings)
    if (current !== undefined) {
      const settings = parseWorkspacesSettings(current)
      if (typeof settings !== 'string') return { settings, fromEnv: [] }
      console.error(`runs: ignoring ${files.settings}: ${current === null ? 'not JSON' : settings}`)
      return settingsFromEnv(env)
    }
    const legacy = await readJson(files.legacy)
    if (legacy !== undefined) {
      const settings = migrateSingleSource(legacy)
      if (typeof settings !== 'string') return { settings, fromEnv: [] }
      console.error(`runs: ignoring ${files.legacy}: ${legacy === null ? 'not JSON' : settings}`)
    }
    return settingsFromEnv(env)
  }

  async function load(): Promise<StoredWorkspaces> {
    const stored = await loadSettings()
    return { ...stored, recentFolders: parseRecent(await readJson(files.recent), stored.settings) }
  }

  return {
    load,
    async save(settings) {
      await writeJson(files.settings, settings)
      return {
        settings,
        fromEnv: [],
        recentFolders: parseRecent(await readJson(files.recent), settings),
      }
    },
    remember(location, folder) {
      const step = async () => {
        const recent = (await readJson(files.recent)) as Record<string, unknown> | undefined
        const all = typeof recent === 'object' && recent !== null ? recent : {}
        const list = Array.isArray(all[location]) ? (all[location] as unknown[]) : []
        const next = [folder, ...list.filter((f) => f !== folder)].slice(0, RECENT_FOLDERS_MAX)
        await writeJson(files.recent, { ...all, [location]: next })
      }
      // Remembers queue, so two quick launches never drop each other's folder.
      const next = recentWrites.then(step, step)
      recentWrites = next.catch(() => {})
      return next
    },
  }
}
