import {
  isPermissionMode,
  NO_OVERRIDES,
  type AgentDefaults,
  type Choice,
  type ControlsTarget,
  type ControlsView,
  type ModelOption,
  type SessionSettings,
  type SettingsPatch,
} from '../../shared/session-settings'

type Raw = Record<string, unknown>

function isRecord(value: unknown): value is Raw {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function rows(value: unknown, field: string): Raw[] {
  return isRecord(value) && Array.isArray(value[field]) ? value[field].filter(isRecord) : []
}

function choices(value: unknown): Choice[] {
  if (!Array.isArray(value)) return []
  return value.filter(isRecord).flatMap((row): Choice[] => {
    const id = str(row.id)
    return id ? [{ id, label: str(row.label) ?? id }] : []
  })
}

const UNAVAILABLE: Partial<Record<string, string>> = {
  'missing-auth': 'No credentials on the Gateway',
  'auth-failed': 'Sign-in failed on the Gateway',
  cooldown: 'Paused after provider errors',
}

function modelRef(provider: string | null, id: string): string {
  return provider && !id.startsWith(`${provider}/`) ? `${provider}/${id}` : id
}

export function parseModels(raw: unknown): ModelOption[] {
  return rows(raw, 'models').flatMap((row): ModelOption[] => {
    const id = str(row.id)
    if (!id) return []
    let unavailable: string | null = null
    if (row.available === false) {
      unavailable = UNAVAILABLE[String(row.unavailableReason)] ?? 'Not available on the Gateway'
    } else if (row.manualSelectionAllowed === false) {
      unavailable = 'The Gateway picks this model automatically'
    }
    return [
      {
        ref: modelRef(str(row.provider), id),
        name: str(row.name) ?? id,
        unavailable,
        thinkingLevels: choices(row.thinkingLevels),
        thinkingDefault: str(row.thinkingDefault),
      },
    ]
  })
}

const OUTCOME_TEXT: Partial<Record<string, string>> = {
  'auth-rejected': 'rejected its credentials',
  unavailable: 'is unavailable',
}

/**
 * Says when a `models.list` answer may be incomplete: providers still loading, a failed
 * catalog refresh, or providers whose credentials were rejected. Null when the list is whole.
 */
export function parseModelsNotice(raw: unknown): string | null {
  if (!isRecord(raw)) return null
  const notes: string[] = []
  const pending = Array.isArray(raw.pendingProviders)
    ? raw.pendingProviders.filter((id): id is string => typeof id === 'string' && id !== '')
    : []
  if (pending.length) notes.push(`Still loading models from ${pending.join(', ')}.`)
  if (raw.refreshFailed === true) {
    notes.push('The Gateway could not refresh its model list, so it may be out of date.')
  }
  for (const outcome of rows(raw, 'providerOutcomes')) {
    const provider = str(outcome.provider)
    const text = OUTCOME_TEXT[String(outcome.status)]
    if (provider && text) notes.push(`${provider} ${text}.`)
  }
  return notes.length ? notes.join(' ') : null
}

function agentDefaults(agents: unknown, agentId: string): AgentDefaults {
  const agent = rows(agents, 'agents').find((row) => row.id === agentId) ?? {}
  const model = isRecord(agent.model) ? str(agent.model.primary) : null
  return {
    model,
    thinkingLevel: str(agent.thinkingDefault),
    thinkingLevels: choices(agent.thinkingLevels),
    permissionMode: isPermissionMode(agent.defaultPermissionMode)
      ? agent.defaultPermissionMode
      : null,
  }
}

/** What `models.list` gave: its answer, or the error that stopped it. */
export type ModelsAnswer = { ok: true; raw: unknown } | { ok: false; error: string }

function modelsFields(
  answer: ModelsAnswer,
): Pick<ControlsView, 'models' | 'modelsError' | 'modelsNotice'> {
  if (!answer.ok) return { models: [], modelsError: answer.error, modelsNotice: null }
  if (!isRecord(answer.raw) || !Array.isArray(answer.raw.models)) {
    return {
      models: [],
      modelsError: 'The Gateway answered models.list without a model list.',
      modelsNotice: null,
    }
  }
  const list = parseModels(answer.raw)
  const notice = parseModelsNotice(answer.raw)
  return {
    models: list,
    modelsError: null,
    modelsNotice: list.length || notice ? notice : 'The Gateway lists no models for this bot.',
  }
}

/** Joins `agents.list`, the `models.list` answer, and an optional `sessions.describe` answer. */
export function parseControlsView(
  agents: unknown,
  agentId: string,
  models: ModelsAnswer,
  described: unknown,
): ControlsView {
  const defaults = agentDefaults(agents, agentId)
  const view: ControlsView = { ...modelsFields(models), settings: NO_OVERRIDES, defaults }
  const row = isRecord(described) && isRecord(described.session) ? described.session : null
  if (!row) return view
  const model = str(row.model)
  const ref = model ? modelRef(str(row.modelProvider), model) : null
  const overridden = row.modelOverrideSource === 'user'
  const levels = choices(row.thinkingLevels)
  return {
    ...view,
    settings: {
      model: overridden ? ref : null,
      thinkingLevel: str(row.thinkingLevel),
      permissionMode: isPermissionMode(row.permissionMode) ? row.permissionMode : null,
    },
    defaults: {
      ...defaults,
      model: defaults.model ?? (overridden ? null : ref),
      thinkingLevel: str(row.thinkingDefault) ?? defaults.thinkingLevel,
      thinkingLevels: levels.length ? levels : defaults.thinkingLevels,
    },
  }
}

function parseOverride(value: unknown): string | null | undefined {
  if (value === null) return null
  return str(value) ?? undefined
}

const PATCH_FIELDS = new Set(['model', 'thinkingLevel', 'permissionMode'])

/** Validates a patch from the renderer. Returns null for anything but known, well-typed fields. */
export function parseSettingsPatch(raw: unknown): SettingsPatch | null {
  if (!isRecord(raw)) return null
  const keys = Object.keys(raw)
  if (keys.length === 0 || keys.some((key) => !PATCH_FIELDS.has(key))) return null
  const patch: SettingsPatch = {}
  for (const key of ['model', 'thinkingLevel'] as const) {
    if (!(key in raw)) continue
    const value = parseOverride(raw[key])
    if (value === undefined) return null
    patch[key] = value
  }
  if ('permissionMode' in raw) {
    const mode = raw.permissionMode
    if (mode !== null && !isPermissionMode(mode)) return null
    patch.permissionMode = mode
  }
  return patch
}

export function parseSessionSettings(raw: unknown): SessionSettings | null {
  if (!isRecord(raw) || Object.keys(raw).length !== PATCH_FIELDS.size) return null
  const patch = parseSettingsPatch(raw)
  return patch ? { ...NO_OVERRIDES, ...patch } : null
}

/** Only the overrides that are set, so the Gateway applies its own defaults for the rest. */
export function setOverrides(settings: SessionSettings): SettingsPatch {
  return Object.fromEntries(Object.entries(settings).filter(([, value]) => value !== null))
}

export function parseControlsTarget(raw: unknown): ControlsTarget | null {
  if (!isRecord(raw)) return null
  const agentId = str(raw.agentId)
  if (!agentId) return null
  const refresh = raw.refresh === true ? { refresh: true } : {}
  if (raw.sessionKey === null) return { agentId, sessionKey: null, ...refresh }
  const sessionKey = str(raw.sessionKey)
  return sessionKey ? { agentId, sessionKey, ...refresh } : null
}
