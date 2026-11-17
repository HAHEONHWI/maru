/** Settings → Account → Model accounts (spec 0019 / #194). Secrets never leave main after submit. */

export const MODEL_ACCOUNTS_WRITE_SCOPE = 'operator.admin'

export type AccountHealth =
  'ok' | 'expiring' | 'expired' | 'missing' | 'failed' | 'static' | 'unknown'

export type AccountAuthType = 'api_key' | 'oauth' | 'token'

export type ModelAccountProfile = {
  readonly profileId: string
  readonly authType: AccountAuthType
  readonly status: AccountHealth
  readonly expiryLabel: string | null
  /** Agent display names whose primary model uses this provider. */
  readonly usedByAgents: readonly string[]
}

export type LoginOption = {
  readonly id: string
  readonly label: string
  readonly hint: string | null
}

export type ModelAccountProvider = {
  readonly provider: string
  readonly displayName: string
  readonly status: AccountHealth
  readonly expiryLabel: string | null
  readonly profiles: readonly ModelAccountProfile[]
  readonly loginOptions: readonly LoginOption[]
  readonly usageSummary: string | null
}

export type ModelAccountsAccess =
  { readonly canManage: true } | { readonly canManage: false; readonly reason: string }

export type ModelAccountsView = {
  readonly connected: boolean
  readonly access: ModelAccountsAccess
  readonly providers: readonly ModelAccountProvider[]
  /** Known providers the Gateway advertises for add-account when none are listed yet. */
  readonly catalog: readonly { readonly id: string; readonly label: string }[]
  readonly error: string | null
}

export type SetApiKeyInput = {
  readonly provider: string
  readonly apiKey: string
  /** Optional OpenAI-compatible (or other) base URL written via config.patch. */
  readonly baseUrl?: string | null
  readonly agentId?: string | null
  /** When true (default), call models.probe after save. */
  readonly probe?: boolean
}

export type SetApiKeyResult =
  | {
      readonly ok: true
      readonly provider: string
      readonly profileId: string
      readonly warning: string | null
      readonly probe: ProbeSummary | null
    }
  | { readonly ok: false; readonly error: string }

export type ProbeInput = {
  readonly provider: string
  readonly profileId?: string | null
  readonly agentId?: string | null
}

export type ProbeSummary = {
  readonly provider: string
  readonly status: string
  readonly latencyMs: number | null
  readonly error: string | null
  readonly results: readonly {
    readonly profileId: string | null
    readonly label: string
    readonly status: string
    readonly error: string | null
  }[]
}

export type ProbeResult =
  | { readonly ok: true; readonly probe: ProbeSummary }
  | { readonly ok: false; readonly error: string }

export type RemoveAccountInput = {
  readonly provider: string
  readonly profileIds?: readonly string[] | null
  readonly agentId?: string | null
}

export type RemoveAccountResult =
  | { readonly ok: true; readonly provider: string; readonly removedProfiles: readonly string[] }
  | { readonly ok: false; readonly error: string }

export type WizardStepType =
  'note' | 'select' | 'text' | 'confirm' | 'multiselect' | 'progress' | 'action'

export type WizardStepOption = {
  readonly value: string
  readonly label: string
  readonly hint: string | null
}

export type WizardStepView = {
  readonly id: string
  readonly type: WizardStepType
  readonly title: string | null
  readonly message: string | null
  readonly options: readonly WizardStepOption[]
  readonly placeholder: string | null
  readonly sensitive: boolean
  readonly externalUrl: string | null
  readonly deviceCode: string | null
  readonly deviceCodeMessage: string | null
}

export type WizardState =
  | { readonly kind: 'running'; readonly sessionId: string; readonly step: WizardStepView | null }
  | { readonly kind: 'done'; readonly sessionId: string }
  | { readonly kind: 'error'; readonly sessionId: string | null; readonly error: string }

export type LoginStartInput = {
  readonly authChoice: string
  readonly agentId?: string | null
}

export type LoginNextInput = {
  readonly sessionId: string
  readonly stepId: string
  readonly value?: string | boolean | string[] | null
}

export type LoginStartResult =
  | { readonly ok: true; readonly wizard: WizardState }
  | { readonly ok: false; readonly error: string }

export type LoginNextResult = LoginStartResult

export interface ModelAccountsApi {
  list(agentId?: string | null): Promise<ModelAccountsView>
  setApiKey(input: SetApiKeyInput): Promise<SetApiKeyResult>
  probe(input: ProbeInput): Promise<ProbeResult>
  remove(input: RemoveAccountInput): Promise<RemoveAccountResult>
  loginStart(input: LoginStartInput): Promise<LoginStartResult>
  loginNext(input: LoginNextInput): Promise<LoginNextResult>
  loginCancel(sessionId: string): Promise<void>
}

export const MODEL_ACCOUNTS_CHANNELS = {
  list: 'model-accounts:list',
  setApiKey: 'model-accounts:set-api-key',
  probe: 'model-accounts:probe',
  remove: 'model-accounts:remove',
  loginStart: 'model-accounts:login-start',
  loginNext: 'model-accounts:login-next',
  loginCancel: 'model-accounts:login-cancel',
} as const

/** Built-in add-account catalog when authStatus does not advertise capabilities. */
export const DEFAULT_PROVIDER_CATALOG: readonly { readonly id: string; readonly label: string }[] =
  [
    { id: 'anthropic', label: 'Anthropic' },
    { id: 'openai', label: 'OpenAI / ChatGPT' },
    { id: 'google', label: 'Google' },
    { id: 'xai', label: 'xAI' },
    { id: 'openrouter', label: 'OpenRouter' },
    { id: 'openai-compatible', label: 'OpenAI-compatible' },
  ]

export function modelAccountsAccess(
  scopes: readonly string[],
  methods: readonly string[],
): ModelAccountsAccess {
  if (!methods.includes('models.authStatus') && !methods.includes('models.authSetApiKey')) {
    return {
      canManage: false,
      reason: 'This Gateway does not advertise model account methods yet. Update OpenClaw.',
    }
  }
  if (!scopes.includes(MODEL_ACCOUNTS_WRITE_SCOPE)) {
    if (scopes.includes('operator.read')) {
      return {
        canManage: false,
        reason:
          'Read-only: listing works with operator.read, but adding or removing accounts needs operator.admin.',
      }
    }
    return {
      canManage: false,
      reason: 'Adding or removing accounts needs operator.admin on this device.',
    }
  }
  return { canManage: true }
}

export function accountStatusTone(status: AccountHealth): 'ok' | 'pending' | 'error' | 'idle' {
  switch (status) {
    case 'ok':
    case 'static':
      return 'ok'
    case 'expiring':
      return 'pending'
    case 'expired':
    case 'missing':
    case 'failed':
      return 'error'
    default:
      return 'idle'
  }
}

export function accountStatusLabel(status: AccountHealth): string {
  switch (status) {
    case 'ok':
      return 'Connected'
    case 'expiring':
      return 'Expiring'
    case 'expired':
      return 'Expired'
    case 'missing':
      return 'Missing'
    case 'failed':
      return 'Failed'
    case 'static':
      return 'Configured'
    default:
      return 'Unknown'
  }
}
