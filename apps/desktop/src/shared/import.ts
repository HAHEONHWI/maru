/** Settings → Import. The renderer never calls `import.run` itself. */

export const IMPORT_SOURCES = ['claude-code', 'codex', 'grok-bot'] as const

export type ImportSourceId = (typeof IMPORT_SOURCES)[number]

export const IMPORT_COMPUTER = 'computer'

export const IMPORT_CHANNELS = {
  run: 'import:run',
  saveSkill: 'import:save-skill',
  pickBundle: 'import:pick-bundle',
  pickFolder: 'import:pick-folder',
  progress: 'import:progress',
} as const

export type ImportPlace = { kind: 'device'; id: string } | { kind: 'computer' }

export type ImportRunRequest = {
  source: ImportSourceId
  place: ImportPlace
  bot: string | null
  exportPath: string | null
  bundlePath: string | null
  dataPath: string | null
  dryRun: boolean
}

export type ImportRunResult =
  | { ok: true; report: string; folder: string; done: boolean }
  | { ok: false; conflict: true }
  | { ok: false; error: string }

export type ImportPickResult =
  { ok: true; path: string } | { ok: false; cancelled: true } | { ok: false; error: string }

export type ImportApi = {
  run(request: ImportRunRequest, onProgress: (line: string) => void): Promise<ImportRunResult>
  saveSkill(): Promise<ImportPickResult>
  pickBundle(): Promise<ImportPickResult>
  pickFolder(): Promise<ImportPickResult>
}

const DEVICE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/
const READABLE_KINDS = new Set(['primary', 'joined', 'ssh'])
const LOCAL_PATH_MAX = 4096

export function importNeedsBot(source: ImportSourceId): boolean {
  return source !== 'grok-bot'
}

export type ImportPlaceOption = { id: string; label: string }

/** Readable devices, then This computer when this app's machine is not one of them. */
export function importPlaces(
  devices: readonly { id: string; kind: string; name: string; self: boolean }[],
): ImportPlaceOption[] {
  const readable = devices.filter((device) => READABLE_KINDS.has(device.kind))
  const places = readable.map((device) => ({ id: device.id, label: device.name }))
  if (!readable.some((device) => device.self)) {
    places.push({ id: IMPORT_COMPUTER, label: 'This computer' })
  }
  return places
}

export function importPathLabel(path: string): string {
  const parts = path.split(/[/\\]/)
  const last = parts[parts.length - 1]
  return last !== undefined && last.length > 0 ? last : path
}

export function importProgressLine(stage: string, done: number, total: number): string {
  const label =
    stage === 'staging'
      ? 'Staging'
      : stage === 'reading'
        ? 'Reading'
        : stage === 'writing'
          ? 'Writing'
          : stage
  return `${label} ${String(done)} of ${String(total)}`
}

export function parseImportRunRequest(value: unknown): ImportRunRequest | null {
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>
  if (!isSource(record.source)) return null
  const place = parsePlace(record.place)
  if (place === null) return null
  const bot = parsePath(record.bot)
  const exportPath = parsePath(record.exportPath)
  const bundlePath = parsePath(record.bundlePath)
  const dataPath = parsePath(record.dataPath)
  if (
    bot === undefined ||
    exportPath === undefined ||
    bundlePath === undefined ||
    dataPath === undefined
  ) {
    return null
  }
  if (typeof record.dryRun !== 'boolean') return null
  return {
    source: record.source,
    place,
    bot,
    exportPath,
    bundlePath,
    dataPath,
    dryRun: record.dryRun,
  }
}

function isSource(value: unknown): value is ImportSourceId {
  return value === 'claude-code' || value === 'codex' || value === 'grok-bot'
}

function parsePlace(value: unknown): ImportPlace | null {
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>
  if (record.kind === 'computer') return { kind: 'computer' }
  if (record.kind !== 'device' || typeof record.id !== 'string') return null
  if (record.id.length > 128 || !DEVICE_ID.test(record.id)) return null
  return { kind: 'device', id: record.id }
}

/** `null` when absent, `undefined` when the value is not a path. */
function parsePath(value: unknown): string | null | undefined {
  if (value === null) return null
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (trimmed.length === 0) return null
  if (trimmed.length > LOCAL_PATH_MAX) return undefined
  return trimmed
}
