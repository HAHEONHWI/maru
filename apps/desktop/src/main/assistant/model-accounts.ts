import { randomUUID } from 'node:crypto'
import type { Bridge } from '@chaeyn/maru-openclaw-bridge/core'
import {
  DEFAULT_PROVIDER_CATALOG,
  modelAccountsAccess,
  type AccountAuthType,
  type AccountHealth,
  type LoginNextInput,
  type LoginStartInput,
  type LoginStartResult,
  type ModelAccountProfile,
  type ModelAccountProvider,
  type ModelAccountsView,
  type ProbeInput,
  type ProbeResult,
  type ProbeSummary,
  type RemoveAccountInput,
  type RemoveAccountResult,
  type SetApiKeyInput,
  type SetApiKeyResult,
  type WizardState,
  type WizardStepType,
  type WizardStepView,
} from '../../shared/model-accounts'
import { formatGatewayError } from './parse'

type Gateway = Pick<Bridge, 'request'>

const AUTH_STATUS_TIMEOUT_MS = 90_000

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

const HEALTH: ReadonlySet<string> = new Set([
  'ok',
  'expiring',
  'expired',
  'missing',
  'failed',
  'static',
  'unknown',
])

function health(value: unknown): AccountHealth {
  const raw = typeof value === 'string' ? value : 'unknown'
  if (raw === 'auth') return 'failed'
  return HEALTH.has(raw) ? (raw as AccountHealth) : 'unknown'
}

function authType(value: unknown): AccountAuthType {
  if (value === 'oauth' || value === 'token' || value === 'api_key') return value
  return 'api_key'
}

function providerLabel(id: string, displayName: string | null): string {
  return displayName ?? id
}

/** Maps each provider id to agent display names whose primary model uses that provider. */
export function agentsByProvider(agentsRaw: unknown): Map<string, string[]> {
  const map = new Map<string, string[]>()
  for (const agent of rows(agentsRaw, 'agents')) {
    const id = str(agent.id)
    if (!id) continue
    const name =
      (isRecord(agent.identity) ? str(agent.identity.name) : null) ?? str(agent.name) ?? id
    const model = isRecord(agent.model) ? str(agent.model.primary) : str(agent.model)
    if (!model) continue
    const slash = model.indexOf('/')
    const provider = slash > 0 ? model.slice(0, slash) : null
    if (!provider) continue
    const list = map.get(provider) ?? []
    if (!list.includes(name)) list.push(name)
    map.set(provider, list)
  }
  return map
}

export function parseAuthStatus(
  raw: unknown,
  usage: Map<string, string[]>,
): ModelAccountProvider[] {
  const providers: ModelAccountProvider[] = []
  for (const row of rows(raw, 'providers')) {
    const provider = str(row.provider)
    if (!provider) continue
    const displayName = providerLabel(provider, str(row.displayName))
    const profiles: ModelAccountProfile[] = []
    for (const profile of rows(row, 'profiles')) {
      const profileId = str(profile.profileId) ?? str(profile.id)
      if (!profileId) continue
      const expiry = isRecord(profile.expiry) ? str(profile.expiry.label) : null
      profiles.push({
        profileId,
        authType: authType(profile.type ?? profile.authType),
        status: health(profile.status),
        expiryLabel: expiry,
        usedByAgents: usage.get(provider) ?? [],
      })
    }
    const loginOptions = rows(row, 'loginOptions')
      .concat(
        rows(raw, 'providerCapabilities')
          .filter((cap) => str(cap.provider) === provider)
          .flatMap((cap) => rows(cap, 'loginOptions')),
      )
      .flatMap((option) => {
        const id = str(option.id)
        if (!id) return []
        return [{ id, label: str(option.label) ?? id, hint: str(option.hint) }]
      })
    const uniqueOptions = new Map(loginOptions.map((option) => [option.id, option]))
    const usageSummary = isRecord(row.usage) ? str(row.usage.summary) : null
    providers.push({
      provider,
      displayName,
      status: health(row.status),
      expiryLabel: isRecord(row.expiry) ? str(row.expiry.label) : null,
      profiles,
      loginOptions: [...uniqueOptions.values()],
      usageSummary,
    })
  }

  // Some Gateways put login options only under providerCapabilities.
  const byProvider = new Map(providers.map((row) => [row.provider, row]))
  for (const cap of rows(raw, 'providerCapabilities')) {
    const provider = str(cap.provider)
    if (!provider) continue
    const options = rows(cap, 'loginOptions').flatMap((option) => {
      const id = str(option.id)
      if (!id) return []
      return [{ id, label: str(option.label) ?? id, hint: str(option.hint) }]
    })
    const existing = byProvider.get(provider)
    if (existing) {
      const merged = new Map(existing.loginOptions.map((option) => [option.id, option]))
      for (const option of options) merged.set(option.id, option)
      byProvider.set(provider, { ...existing, loginOptions: [...merged.values()] })
      continue
    }
    if (options.length === 0) continue
    byProvider.set(provider, {
      provider,
      displayName: providerLabel(provider, str(cap.displayName)),
      status: 'missing',
      expiryLabel: null,
      profiles: [],
      loginOptions: options,
      usageSummary: null,
    })
  }

  return [...byProvider.values()]
}

export function parseProbe(raw: unknown): ProbeSummary | null {
  if (!isRecord(raw)) return null
  const provider = str(raw.provider)
  const status = str(raw.status)
  if (!provider || !status) return null
  return {
    provider,
    status,
    latencyMs: typeof raw.latencyMs === 'number' ? raw.latencyMs : null,
    error: str(raw.error),
    results: rows(raw, 'results').map((row) => ({
      profileId: str(row.profileId),
      label: str(row.label) ?? str(row.profileId) ?? 'account',
      status: str(row.status) ?? 'unknown',
      error: str(row.error),
    })),
  }
}

function parseWizardStep(raw: unknown): WizardStepView | null {
  if (!isRecord(raw)) return null
  const id = str(raw.id)
  const type = str(raw.type)
  if (!id || !type) return null
  const allowed: WizardStepType[] = [
    'note',
    'select',
    'text',
    'confirm',
    'multiselect',
    'progress',
    'action',
  ]
  if (!allowed.includes(type as WizardStepType)) return null
  const device = isRecord(raw.deviceCode) ? raw.deviceCode : null
  return {
    id,
    type: type as WizardStepType,
    title: str(raw.title),
    message: str(raw.message),
    options: rows(raw, 'options').flatMap((option) => {
      const label = str(option.label)
      if (!label) return []
      const value =
        typeof option.value === 'string' ||
        typeof option.value === 'number' ||
        typeof option.value === 'boolean'
          ? String(option.value)
          : label
      return [{ value, label, hint: str(option.hint) }]
    }),
    placeholder: str(raw.placeholder),
    sensitive: raw.sensitive === true,
    externalUrl: str(raw.externalUrl),
    deviceCode: device ? str(device.code) : null,
    deviceCodeMessage: device ? str(device.message) : null,
  }
}

export function parseWizardResult(raw: unknown, fallbackSessionId: string | null): WizardState {
  if (!isRecord(raw)) {
    return { kind: 'error', sessionId: fallbackSessionId, error: 'Unexpected wizard response' }
  }
  const sessionId = str(raw.sessionId) ?? fallbackSessionId
  if (str(raw.error)) {
    return { kind: 'error', sessionId, error: str(raw.error) ?? 'Sign-in failed' }
  }
  if (raw.done === true) {
    return { kind: 'done', sessionId: sessionId ?? fallbackSessionId ?? '' }
  }
  if (!sessionId) {
    return { kind: 'error', sessionId: null, error: 'Wizard session missing' }
  }
  return { kind: 'running', sessionId, step: parseWizardStep(raw.step) }
}

export function parseProviderId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const value = raw.trim()
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(value)) return null
  return value
}

export function parseSetApiKeyInput(raw: unknown): SetApiKeyInput | null {
  if (!isRecord(raw)) return null
  const provider = parseProviderId(raw.provider)
  const apiKey = typeof raw.apiKey === 'string' ? raw.apiKey.trim() : ''
  if (!provider || apiKey === '') return null
  const baseUrl =
    raw.baseUrl === null || raw.baseUrl === undefined
      ? null
      : typeof raw.baseUrl === 'string'
        ? raw.baseUrl.trim() || null
        : null
  if (baseUrl !== null) {
    try {
      const url = new URL(baseUrl)
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    } catch {
      return null
    }
  }
  return {
    provider,
    apiKey,
    baseUrl,
    agentId: str(raw.agentId),
    probe: raw.probe !== false,
  }
}

export function parseProbeInput(raw: unknown): ProbeInput | null {
  if (!isRecord(raw)) return null
  const provider = parseProviderId(raw.provider)
  if (!provider) return null
  return {
    provider,
    profileId: str(raw.profileId),
    agentId: str(raw.agentId),
  }
}

export function parseRemoveInput(raw: unknown): RemoveAccountInput | null {
  if (!isRecord(raw)) return null
  const provider = parseProviderId(raw.provider)
  if (!provider) return null
  const profileIds = Array.isArray(raw.profileIds)
    ? raw.profileIds.filter((id): id is string => typeof id === 'string' && id !== '')
    : null
  return { provider, profileIds, agentId: str(raw.agentId) }
}

export function parseLoginStartInput(raw: unknown): LoginStartInput | null {
  if (!isRecord(raw)) return null
  const authChoice = str(raw.authChoice)
  if (!authChoice) return null
  return { authChoice, agentId: str(raw.agentId) }
}

export function parseLoginNextInput(raw: unknown): LoginNextInput | null {
  if (!isRecord(raw)) return null
  const sessionId = str(raw.sessionId)
  const stepId = str(raw.stepId)
  if (!sessionId || !stepId) return null
  const value = raw.value
  if (
    value !== undefined &&
    value !== null &&
    typeof value !== 'string' &&
    typeof value !== 'boolean' &&
    !(Array.isArray(value) && value.every((item) => typeof item === 'string'))
  ) {
    return null
  }
  return {
    sessionId,
    stepId,
    value: value as string | boolean | string[] | null | undefined,
  }
}

async function patchProviderBaseUrl(
  gateway: Gateway,
  provider: string,
  baseUrl: string,
): Promise<string | null> {
  const snapshot = await gateway.request<unknown>('config.get', {})
  if (!isRecord(snapshot)) return 'Gateway config.get returned an unexpected payload'
  const hash = str(snapshot.hash) ?? str(snapshot.baseHash)
  const patch = {
    models: {
      providers: {
        [provider]: {
          baseUrl,
          api: 'openai-completions',
        },
      },
    },
  }
  await gateway.request('config.patch', {
    raw: JSON.stringify(patch),
    ...(hash ? { baseHash: hash } : {}),
  })
  return null
}

export async function listModelAccounts(
  gateway: Gateway | null,
  scopes: readonly string[],
  methods: readonly string[],
  agentId?: string | null,
): Promise<ModelAccountsView> {
  const access = modelAccountsAccess(scopes, methods)
  if (!gateway) {
    return {
      connected: false,
      access,
      providers: [],
      catalog: DEFAULT_PROVIDER_CATALOG,
      error: 'Connect to the Gateway to manage model accounts.',
    }
  }
  if (!methods.includes('models.authStatus')) {
    return {
      connected: true,
      access,
      providers: [],
      catalog: DEFAULT_PROVIDER_CATALOG,
      error: 'This Gateway does not support models.authStatus yet.',
    }
  }
  try {
    const [status, agents] = await Promise.all([
      gateway.request(
        'models.authStatus',
        { refresh: true, ...(agentId ? { agentId } : {}) },
        // A refresh checks every provider's credentials, which can outlast the default timeout.
        { timeoutMs: AUTH_STATUS_TIMEOUT_MS },
      ),
      gateway.request('agents.list', {}).catch(() => null),
    ])
    const usage = agentsByProvider(agents)
    const providers = parseAuthStatus(status, usage)
    const catalogIds = new Set(providers.map((row) => row.provider))
    const catalog = [
      ...providers.map((row) => ({ id: row.provider, label: row.displayName })),
      ...DEFAULT_PROVIDER_CATALOG.filter((row) => !catalogIds.has(row.id)),
    ]
    return { connected: true, access, providers, catalog, error: null }
  } catch (error) {
    return {
      connected: true,
      access,
      providers: [],
      catalog: DEFAULT_PROVIDER_CATALOG,
      error: formatGatewayError(error, 'models.authStatus'),
    }
  }
}

export async function setApiKey(gateway: Gateway, input: SetApiKeyInput): Promise<SetApiKeyResult> {
  try {
    if (input.baseUrl) {
      const patchError = await patchProviderBaseUrl(gateway, input.provider, input.baseUrl)
      if (patchError) return { ok: false, error: patchError }
    }
    const result = await gateway.request<unknown>('models.authSetApiKey', {
      provider: input.provider,
      apiKey: input.apiKey,
      ...(input.agentId ? { agentId: input.agentId } : {}),
    })
    if (!isRecord(result)) return { ok: false, error: 'Unexpected authSetApiKey response' }
    const provider = str(result.provider) ?? input.provider
    const profileId = str(result.profileId)
    if (!profileId) return { ok: false, error: 'Gateway did not return a profile id' }
    await gateway
      .request('models.authRefresh', {
        operation: 'login',
        ...(input.agentId ? { agentId: input.agentId } : {}),
      })
      .catch(() => undefined)
    let probe: ProbeSummary | null = null
    if (input.probe !== false) {
      try {
        probe = parseProbe(
          await gateway.request('models.probe', {
            provider,
            profileId,
            ...(input.agentId ? { agentId: input.agentId } : {}),
          }),
        )
      } catch (error) {
        probe = {
          provider,
          status: 'unknown',
          latencyMs: null,
          error: formatGatewayError(error, 'models.probe'),
          results: [],
        }
      }
    }
    return {
      ok: true,
      provider,
      profileId,
      warning: str(result.warning),
      probe,
    }
  } catch (error) {
    return { ok: false, error: formatGatewayError(error, 'models.authSetApiKey') }
  }
}

export async function probeAccount(gateway: Gateway, input: ProbeInput): Promise<ProbeResult> {
  try {
    const probe = parseProbe(
      await gateway.request('models.probe', {
        provider: input.provider,
        ...(input.profileId ? { profileId: input.profileId } : {}),
        ...(input.agentId ? { agentId: input.agentId } : {}),
      }),
    )
    if (!probe) return { ok: false, error: 'Unexpected probe response' }
    return { ok: true, probe }
  } catch (error) {
    return { ok: false, error: formatGatewayError(error, 'models.probe') }
  }
}

export async function removeAccount(
  gateway: Gateway,
  input: RemoveAccountInput,
): Promise<RemoveAccountResult> {
  try {
    const result = await gateway.request<unknown>('models.authLogout', {
      provider: input.provider,
      ...(input.profileIds && input.profileIds.length > 0
        ? { profileIds: [...input.profileIds] }
        : {}),
      ...(input.agentId ? { agentId: input.agentId } : {}),
    })
    await gateway
      .request('models.authRefresh', {
        operation: 'logout',
        ...(input.agentId ? { agentId: input.agentId } : {}),
      })
      .catch(() => undefined)
    const removedProfiles =
      isRecord(result) && Array.isArray(result.removedProfiles)
        ? result.removedProfiles.filter((id): id is string => typeof id === 'string')
        : (input.profileIds ?? [])
    return {
      ok: true,
      provider: (isRecord(result) ? str(result.provider) : null) ?? input.provider,
      removedProfiles: [...removedProfiles],
    }
  } catch (error) {
    return { ok: false, error: formatGatewayError(error, 'models.authLogout') }
  }
}

export async function startLogin(
  gateway: Gateway,
  input: LoginStartInput,
  createSessionId: () => string = randomUUID,
): Promise<LoginStartResult> {
  const sessionId = createSessionId()
  try {
    const result = await gateway.request('models.authLogin', {
      sessionId,
      authChoice: input.authChoice,
      ...(input.agentId ? { agentId: input.agentId } : {}),
    })
    return { ok: true, wizard: parseWizardResult(result, sessionId) }
  } catch (error) {
    return { ok: false, error: formatGatewayError(error, 'models.authLogin') }
  }
}

export async function continueLogin(
  gateway: Gateway,
  input: LoginNextInput,
): Promise<LoginStartResult> {
  try {
    const result = await gateway.request('wizard.next', {
      sessionId: input.sessionId,
      answer: {
        stepId: input.stepId,
        ...(input.value !== undefined && input.value !== null ? { value: input.value } : {}),
      },
    })
    const wizard = parseWizardResult(result, input.sessionId)
    if (wizard.kind === 'done') {
      await gateway.request('models.authRefresh', { operation: 'login' }).catch(() => undefined)
    }
    return { ok: true, wizard }
  } catch (error) {
    return { ok: false, error: formatGatewayError(error, 'wizard.next') }
  }
}

export async function cancelLogin(gateway: Gateway, sessionId: string): Promise<void> {
  await gateway.request('wizard.cancel', { sessionId }).catch(() => undefined)
}
