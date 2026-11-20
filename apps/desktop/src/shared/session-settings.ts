import type { ConnectionState } from './assistant'

/** OpenClaw session permission modes (`sessions.patch` `permissionMode`). */
export const PERMISSION_MODES = ['read-only', 'guarded', 'workspace', 'full'] as const

export type PermissionMode = (typeof PERMISSION_MODES)[number]

export function isPermissionMode(value: unknown): value is PermissionMode {
  return (PERMISSION_MODES as readonly unknown[]).includes(value)
}

export const PERMISSION_COPY: Record<PermissionMode, { label: string; description: string }> = {
  'read-only': {
    label: 'Read only',
    description: 'Reads files in the workspace. Cannot change files or run commands.',
  },
  guarded: {
    label: 'Ask first',
    description: 'Works in the workspace and asks you before commands outside the allowlist.',
  },
  workspace: {
    label: 'Auto review',
    description:
      'Works in the workspace. A reviewer model checks commands and asks you when unsure.',
  },
  full: {
    label: 'Full access',
    description: 'Any file, any command, and no approvals.',
  },
}

/** The menu and radio value for "no override". */
export const DEFAULT_CHOICE = ''

export type Choice = { id: string; label: string }

export type ModelOption = {
  /** `provider/id`, the value `sessions.patch` takes. */
  ref: string
  name: string
  /** Null when the model can be selected; otherwise why it cannot. */
  unavailable: string | null
  thinkingLevels: Choice[]
  thinkingDefault: string | null
}

/** A chat's own overrides. Null follows the agent's default. */
export type SessionSettings = {
  model: string | null
  thinkingLevel: string | null
  permissionMode: PermissionMode | null
}

export const NO_OVERRIDES: SessionSettings = {
  model: null,
  thinkingLevel: null,
  permissionMode: null,
}

/** What a chat uses when it has no override. */
export type AgentDefaults = {
  model: string | null
  thinkingLevel: string | null
  thinkingLevels: Choice[]
  permissionMode: PermissionMode | null
}

export type ControlsView = {
  models: ModelOption[]
  settings: SessionSettings
  defaults: AgentDefaults
  /** Why `models.list` gave no list (the picker shows it with Retry); null or absent when it loaded. */
  modelsError?: string | null
  /** A list that loaded but may be incomplete, such as providers still loading or a failed refresh. */
  modelsNotice?: string | null
}

/** `refresh` asks the Gateway to rebuild its model catalog instead of answering from cache. */
export type ControlsTarget = { agentId: string; sessionKey: string | null; refresh?: boolean }

export type SettingsPatch = Partial<SessionSettings>

export type PatchResult = { ok: true; view: ControlsView } | { ok: false; error: string }

/** Levels shown when the Gateway does not list the model's own levels. */
export const FALLBACK_THINKING_LEVELS: Choice[] = ['off', 'low', 'medium', 'high', 'max'].map(
  (id) => ({ id, label: id }),
)

const THINKING_LABELS: Partial<Record<string, string>> = { xhigh: 'Extra high' }

export function thinkingLabel(id: string): string {
  return THINKING_LABELS[id] ?? id.charAt(0).toUpperCase() + id.slice(1)
}

export function thinkingLevelsFor(view: ControlsView, model: string | null): Choice[] {
  const option = view.models.find((candidate) => candidate.ref === model)
  if (option?.thinkingLevels.length) return option.thinkingLevels
  if (view.defaults.thinkingLevels.length) return view.defaults.thinkingLevels
  return FALLBACK_THINKING_LEVELS
}

export function modelName(view: ControlsView, ref: string | null): string {
  if (!ref) return 'Default model'
  return view.models.find((option) => option.ref === ref)?.name ?? ref.slice(ref.indexOf('/') + 1)
}

export type Availability = { ok: true } | { ok: false; reason: string }

export type MenuChoice = {
  id: string
  label: string
  detail?: string
  disabledReason?: string | null
}

/** The permission menu's items, shared by the composer and Settings → New chats. */
export function permissionItems(
  agentDefault: PermissionMode | null,
  fullAccess: Availability,
  host = 'the Gateway',
): MenuChoice[] {
  return [
    {
      id: DEFAULT_CHOICE,
      label: agentDefault ? `Default (${PERMISSION_COPY[agentDefault].label})` : 'Default',
      detail: `Follows the agent’s setting on ${host}.`,
    },
    ...PERMISSION_MODES.map((mode) => ({
      id: mode,
      label: PERMISSION_COPY[mode].label,
      detail: PERMISSION_COPY[mode].description,
      disabledReason: mode === 'full' && !fullAccess.ok ? fullAccess.reason : null,
    })),
  ]
}

export type ControlAccess = {
  model: Availability
  thinking: Availability
  permission: Availability
  fullAccess: Availability
}

const OK: Availability = { ok: true }

function scopeList(scopes: readonly string[]): string {
  return scopes.length ? scopes.join(', ') : 'no scopes'
}

/** Which controls this connection may change, and why not when it may not. */
export function controlAccess(connection: ConnectionState): ControlAccess {
  if (connection.kind !== 'connected') {
    const off: Availability = { ok: false, reason: 'Connect to the Gateway to change this.' }
    return { model: off, thinking: off, permission: off, fullAccess: off }
  }
  const { scopes, methods } = connection
  const admin = scopes.includes('operator.admin')
  let patch: Availability = OK
  if (!methods.includes('sessions.patch')) {
    patch = { ok: false, reason: 'This Gateway does not offer sessions.patch.' }
  } else if (!admin && !scopes.includes('operator.write')) {
    patch = {
      ok: false,
      reason: `Needs the operator.write scope. This device has ${scopeList(scopes)}.`,
    }
  }
  const model: Availability =
    patch.ok && !methods.includes('models.list')
      ? { ok: false, reason: 'This Gateway does not offer models.list.' }
      : patch
  const fullAccess: Availability =
    patch.ok && !admin
      ? {
          ok: false,
          reason: `Full access needs the operator.admin scope. This device has ${scopeList(scopes)}.`,
        }
      : patch
  return { model, thinking: patch, permission: patch, fullAccess }
}

/** Drops defaults this connection or model list cannot apply to a new chat. */
export function applicableOverrides(
  wanted: SessionSettings,
  view: ControlsView,
  access: ControlAccess,
): SessionSettings {
  const model =
    access.model.ok &&
    view.models.some((option) => option.ref === wanted.model && !option.unavailable)
      ? wanted.model
      : null
  const levels = thinkingLevelsFor(view, model ?? view.defaults.model)
  const thinkingLevel =
    access.thinking.ok && levels.some((level) => level.id === wanted.thinkingLevel)
      ? wanted.thinkingLevel
      : null
  const permissionAccess = wanted.permissionMode === 'full' ? access.fullAccess : access.permission
  return {
    model,
    thinkingLevel,
    permissionMode: permissionAccess.ok ? wanted.permissionMode : null,
  }
}
