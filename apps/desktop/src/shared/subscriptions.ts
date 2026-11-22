import type { Account, HTTP_PROVIDERS } from '@chaeyn/maru-protocol'

export type HttpProvider = (typeof HTTP_PROVIDERS)[number]

export type SubscriptionProvider = 'chatgpt' | 'claude' | 'codex' | HttpProvider

export type SubscriptionRingTone = 'ok' | 'warn' | 'muted'

export type SubscriptionStatusPresentation = {
  readonly tone: SubscriptionRingTone
  readonly label: string
}

export type ServerAccountEntry = {
  readonly serverId: string
  readonly deviceName: string
  readonly account: Account
  readonly identity?: string | null
  readonly usage?: number | null
}

export type SubscriptionDeviceState = {
  readonly serverId: string
  readonly deviceName: string
  readonly accountId: string
  readonly status: Account['status']
  readonly tone: SubscriptionRingTone
  readonly statusLabel: string
  readonly error: string | null
  readonly skipUntil: string | null
  readonly usage: number | null
  readonly action: 'sign-in' | 'sign-out' | 'remove' | null
  readonly engine: 'claude' | 'codex' | null
  readonly canTest: boolean
  readonly canUseApiKey: boolean
  readonly signingIn: boolean
  readonly signIn: DeviceSignIn | null
  readonly notice: SignInNoticeText | null
  readonly planShared: boolean | null
  readonly usageUrl: string | null
}

export type SubscriptionAccountGroup = {
  readonly key: string
  readonly kind: Account['kind']
  readonly provider: SubscriptionProvider
  readonly providerLabel: string
  readonly label: string
  readonly identity: string | null
  readonly perDevice: boolean
  readonly tone: SubscriptionRingTone
  readonly statusLabel: string
  readonly usage: number | null
  readonly devices: readonly SubscriptionDeviceState[]
}

export type ConnectedServerSummary = {
  readonly serverId: string
  readonly deviceName: string
  readonly url: string
  readonly connected: boolean
}

export type SubscriptionsSnapshot = {
  readonly servers: readonly ConnectedServerSummary[]
  readonly entries: readonly ServerAccountEntry[]
  readonly accounts: readonly SubscriptionAccountGroup[]
  readonly signingIn: readonly SignInProgress[]
  readonly notices: readonly SignInNotice[]
}

export type SubscriptionActionInput = {
  readonly serverId: string
  readonly accountId: string
  readonly engine?: 'claude' | 'codex'
}

export type SignInPhase =
  | { readonly phase: 'preparing' }
  | { readonly phase: 'downloading' }
  | { readonly phase: 'waiting-for-code'; readonly url: string }
  | { readonly phase: 'waiting-for-browser'; readonly url: string; readonly code: string }
  | { readonly phase: 'verifying' }
  | { readonly phase: 'done' }
  | { readonly phase: 'failed'; readonly reason: string }

export type DeviceSignIn = {
  readonly phase: SignInPhase | null
  readonly startedAt: number | null
}

export type SignInProgress = SubscriptionActionInput & Partial<DeviceSignIn>

export type SignInRowView = {
  readonly text: string
  readonly panel: 'code' | 'device-code' | null
  readonly url: string | null
  readonly code: string | null
}

const NO_PANEL = { panel: null, url: null, code: null } as const

export function signInRowView(phase: SignInPhase | null): SignInRowView {
  if (!phase) return { text: 'Finish in your browser', ...NO_PANEL }
  switch (phase.phase) {
    case 'preparing':
      return { text: 'Preparing…', ...NO_PANEL }
    case 'downloading':
      return { text: 'Downloading…', ...NO_PANEL }
    case 'waiting-for-code':
      return { text: 'Waiting for code…', panel: 'code', url: phase.url, code: null }
    case 'waiting-for-browser':
      return {
        text: 'Waiting for the browser…',
        panel: 'device-code',
        url: phase.url,
        code: phase.code,
      }
    case 'verifying':
      return { text: 'Checking…', ...NO_PANEL }
    case 'done':
      return { text: 'Signed in', ...NO_PANEL }
    case 'failed':
      return { text: phase.reason, ...NO_PANEL }
  }
}

export function formatElapsed(ms: number): string {
  return `${String(Math.max(0, Math.floor(ms / 1000)))}s`
}

export type SignInRetry = 'sign-in' | 'test'

export type SignInNoticeText = {
  readonly tone: 'ok' | 'error'
  readonly text: string
  readonly retry?: SignInRetry
}

export type SignInNotice = SubscriptionActionInput & SignInNoticeText

export type SubscriptionCodeInput = SubscriptionActionInput & {
  readonly code: string
}

export type SubscriptionKeyInput = SubscriptionActionInput & {
  readonly apiKey: string
}

export type AddSubscriptionInput =
  | {
      readonly serverId: string
      readonly kind: 'api-key'
      readonly id: string
      readonly label: string
      readonly provider: HttpProvider
      readonly apiKey: string
      readonly baseUrl?: string | null
    }
  | {
      readonly serverId: string
      readonly kind: 'subscription'
      readonly id: string
      readonly label: string
      readonly engine: 'claude'
    }
  | {
      readonly serverId: string
      readonly kind: 'chatgpt'
      readonly id: string
      readonly label: string
    }

export type SubscriptionActionResult =
  | { readonly ok: true; readonly message?: string }
  | { readonly ok: false; readonly error: string; readonly onRow?: boolean }

export interface SubscriptionsApi {
  snapshot(): Promise<SubscriptionsSnapshot>
  onChange(listener: (snapshot: SubscriptionsSnapshot) => void): () => void
  signIn(input: SubscriptionActionInput): Promise<SubscriptionActionResult>
  signOut(input: SubscriptionActionInput): Promise<SubscriptionActionResult>
  test(input: SubscriptionActionInput): Promise<SubscriptionActionResult>
  add(input: AddSubscriptionInput): Promise<SubscriptionActionResult>
  cancel(input: SubscriptionActionInput): Promise<SubscriptionActionResult>
  submitCode(input: SubscriptionCodeInput): Promise<SubscriptionActionResult>
  submitKey(input: SubscriptionKeyInput): Promise<SubscriptionActionResult>
  check(input: SubscriptionActionInput): Promise<SubscriptionActionResult>
}

export const SUBSCRIPTIONS_CHANNELS = {
  snapshot: 'subscriptions:snapshot',
  changed: 'subscriptions:changed',
  signIn: 'subscriptions:sign-in',
  signOut: 'subscriptions:sign-out',
  test: 'subscriptions:test',
  add: 'subscriptions:add',
  cancel: 'subscriptions:cancel',
  submitCode: 'subscriptions:submit-code',
  submitKey: 'subscriptions:submit-key',
  check: 'subscriptions:check',
} as const

export const CLAUDE_SIGN_IN_CODE = /^[A-Za-z0-9_#.~-]{8,512}$/

export function isClaudeSignInCode(code: string): boolean {
  return CLAUDE_SIGN_IN_CODE.test(code)
}

export const CHATGPT_USAGE_URL = 'https://chatgpt.com/#settings/Usage'

export const EMPTY_SUBSCRIPTIONS_SNAPSHOT: SubscriptionsSnapshot = {
  servers: [],
  entries: [],
  accounts: [],
  signingIn: [],
  notices: [],
}

const HTTP_PROVIDER_LABELS: Record<HttpProvider, string> = {
  anthropic: 'Anthropic API key',
  openai: 'OpenAI API key',
  google: 'Google API key',
  xai: 'xAI API key',
  openrouter: 'OpenRouter API key',
  'openai-compatible': 'OpenAI-compatible API key',
}

const PROVIDER_ORDER: Record<SubscriptionProvider, number> = {
  chatgpt: 0,
  claude: 1,
  codex: 2,
  openai: 3,
  anthropic: 4,
  google: 5,
  xai: 6,
  openrouter: 7,
  'openai-compatible': 8,
}

const TONE_PRIORITY: Record<SubscriptionRingTone, number> = {
  warn: 2,
  ok: 1,
  muted: 0,
}

const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i

export function extractAccountEmail(text: string): string | null {
  const match = EMAIL_PATTERN.exec(text)
  return match ? match[0].toLowerCase() : null
}

export function clampUsage(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  if (value <= 0) return 0
  if (value >= 1) return 1
  return value
}

export function providerOfAccount(account: Account): SubscriptionProvider {
  if (account.kind === 'chatgpt') return 'chatgpt'
  if (account.kind === 'subscription') return account.engine
  return account.provider
}

export function providerLabelOf(account: Account): string {
  if (account.kind === 'chatgpt') return 'ChatGPT'
  if (account.kind === 'subscription') {
    return account.engine === 'claude' ? 'Claude' : 'Codex'
  }
  return HTTP_PROVIDER_LABELS[account.provider]
}

export function accountKindLabel(account: Account): string {
  if (account.kind === 'chatgpt') return 'ChatGPT plan'
  if (account.kind === 'subscription') return `${providerLabelOf(account)} subscription`
  return providerLabelOf(account)
}

const KIND_ORDER: Record<Account['kind'], number> = { chatgpt: 0, subscription: 1, 'api-key': 2 }

export function accountKindOrder(account: Account | undefined): number {
  return account ? KIND_ORDER[account.kind] : 3
}

export function statusPresentation(
  account: Pick<Account, 'kind' | 'status'>,
): SubscriptionStatusPresentation {
  if (account.kind === 'chatgpt') {
    switch (account.status) {
      case 'signed-in':
        return { tone: 'ok', label: 'Signed in' }
      case 'needs-sign-in':
        return { tone: 'warn', label: 'Needs sign-in' }
      case 'plan-sharing-not-granted':
        return { tone: 'warn', label: 'Plan sharing not granted' }
      case 'usage-limit-reached':
        return { tone: 'warn', label: 'Usage limit reached' }
      case 'signed-out':
        return { tone: 'muted', label: 'Signed out' }
    }
  }
  if (account.kind === 'subscription') {
    switch (account.status) {
      case 'signed-in':
        return { tone: 'ok', label: 'Signed in' }
      case 'needs-sign-in':
        return { tone: 'warn', label: 'Needs sign-in' }
      case 'signed-out':
        return { tone: 'muted', label: 'Signed out' }
    }
  }
  switch (account.status) {
    case 'ok':
      return { tone: 'ok', label: 'OK' }
    case 'needs-sign-in':
      return { tone: 'warn', label: 'Needs sign-in' }
    case 'unusable':
      return { tone: 'warn', label: 'Unusable' }
    case 'unknown':
      return { tone: 'muted', label: 'Unknown' }
  }
  return { tone: 'muted', label: 'Unknown' }
}

export function deviceActionOf(account: Account): 'sign-in' | 'sign-out' | 'remove' | null {
  if (account.kind === 'chatgpt') {
    return account.status === 'signed-in' || account.status === 'usage-limit-reached'
      ? 'sign-out'
      : 'sign-in'
  }
  if (account.kind === 'subscription') {
    if (account.engine === 'codex') {
      return account.status === 'signed-in' ? null : 'sign-in'
    }
    return account.status === 'signed-in' ? 'sign-out' : 'sign-in'
  }
  return 'remove'
}

export function accountIdentityOf(entry: ServerAccountEntry): string | null {
  const explicit = entry.identity?.trim()
  if (explicit) return explicit.toLowerCase()
  return extractAccountEmail(entry.account.label)
}

function providerBucket(account: Account): string {
  if (account.kind === 'chatgpt') return 'chatgpt'
  if (account.kind === 'subscription') return `subscription:${account.engine}`
  return `api-key:${account.provider}${account.baseUrl ? `:${account.baseUrl}` : ''}`
}

function aggregateTone(devices: readonly SubscriptionDeviceState[]): SubscriptionRingTone {
  let best: SubscriptionRingTone = 'muted'
  for (const device of devices) {
    if (TONE_PRIORITY[device.tone] > TONE_PRIORITY[best]) best = device.tone
  }
  return best
}

function aggregateStatusLabel(
  devices: readonly SubscriptionDeviceState[],
  tone: SubscriptionRingTone,
): string {
  const first = devices[0]
  if (!first) return 'Unknown'
  if (devices.every((device) => device.statusLabel === first.statusLabel)) {
    return first.statusLabel
  }
  const matching = devices.find((device) => device.tone === tone)
  return matching ? matching.statusLabel : first.statusLabel
}

function aggregateUsage(devices: readonly SubscriptionDeviceState[]): number | null {
  let peak: number | null = null
  for (const device of devices) {
    if (device.usage === null) continue
    peak = peak === null ? device.usage : Math.max(peak, device.usage)
  }
  return peak
}

function planSharedOf(account: Account): boolean | null {
  if (account.kind !== 'chatgpt') return null
  if (account.status === 'plan-sharing-not-granted') return false
  if (account.status === 'signed-in' || account.status === 'usage-limit-reached') return true
  return null
}

export function groupSubscriptions(
  entries: readonly ServerAccountEntry[],
  signingIn: readonly SignInProgress[] = [],
  notices: readonly SignInNotice[] = [],
): SubscriptionAccountGroup[] {
  const buckets = new Map<
    string,
    {
      kind: Account['kind']
      provider: SubscriptionProvider
      providerLabel: string
      label: string
      identity: string | null
      perDevice: boolean
      devices: SubscriptionDeviceState[]
    }
  >()

  for (const entry of entries) {
    const { account } = entry
    const identity = accountIdentityOf(entry)
    const bucket = providerBucket(account)
    const key =
      identity !== null
        ? `${bucket}::identity:${identity}`
        : `${bucket}::device:${entry.serverId}:${account.id}`
    const engine = account.kind === 'subscription' ? account.engine : null
    const entryEngine = engine === 'codex' ? 'codex' : undefined
    const sameAccount = (input: SubscriptionActionInput) =>
      input.serverId === entry.serverId &&
      input.accountId === account.id &&
      (input.engine === 'codex' ? 'codex' : undefined) === entryEngine
    const progress = signingIn.find(sameAccount)
    const pending = progress !== undefined
    const notice = notices.find(sameAccount)
    const presentation = pending
      ? { tone: 'muted' as const, label: 'Signing in…' }
      : statusPresentation(account)
    const deviceState: SubscriptionDeviceState = {
      serverId: entry.serverId,
      deviceName: entry.deviceName,
      accountId: account.id,
      status: account.status,
      tone: presentation.tone,
      statusLabel: presentation.label,
      error: account.error,
      skipUntil: account.skipUntil,
      usage: clampUsage(entry.usage),
      action: deviceActionOf(account),
      engine,
      canTest: account.kind === 'api-key',
      canUseApiKey: engine === 'codex' && account.status !== 'signed-in',
      signingIn: pending,
      signIn: progress
        ? { phase: progress.phase ?? null, startedAt: progress.startedAt ?? null }
        : null,
      notice: notice
        ? {
            tone: notice.tone,
            text: notice.text,
            ...(notice.retry ? { retry: notice.retry } : {}),
          }
        : null,
      planShared: planSharedOf(account),
      usageUrl: account.kind === 'chatgpt' ? CHATGPT_USAGE_URL : null,
    }
    const existing = buckets.get(key)
    if (existing) {
      const sameDevice = existing.devices.findIndex(
        (candidate) =>
          candidate.serverId === deviceState.serverId &&
          candidate.accountId === deviceState.accountId,
      )
      if (sameDevice >= 0) existing.devices[sameDevice] = deviceState
      else existing.devices.push(deviceState)
    } else {
      buckets.set(key, {
        kind: account.kind,
        provider: providerOfAccount(account),
        providerLabel: providerLabelOf(account),
        label: account.label,
        identity,
        perDevice: identity === null,
        devices: [deviceState],
      })
    }
  }

  return [...buckets.entries()]
    .map(([key, group]): SubscriptionAccountGroup => {
      const devices = [...group.devices].sort(
        (a, b) =>
          a.deviceName.localeCompare(b.deviceName) ||
          a.serverId.localeCompare(b.serverId) ||
          a.accountId.localeCompare(b.accountId),
      )
      const tone = aggregateTone(devices)
      return {
        key,
        kind: group.kind,
        provider: group.provider,
        providerLabel: group.providerLabel,
        label: group.label,
        identity: group.identity,
        perDevice: group.perDevice,
        tone,
        statusLabel: aggregateStatusLabel(devices, tone),
        usage: aggregateUsage(devices),
        devices,
      }
    })
    .sort(
      (a, b) =>
        PROVIDER_ORDER[a.provider] - PROVIDER_ORDER[b.provider] ||
        a.label.localeCompare(b.label) ||
        a.key.localeCompare(b.key),
    )
}

export function buildSubscriptionsSnapshot(
  servers: readonly ConnectedServerSummary[],
  entries: readonly ServerAccountEntry[],
  signingIn: readonly SignInProgress[] = [],
  notices: readonly SignInNotice[] = [],
): SubscriptionsSnapshot {
  return {
    servers: [...servers],
    entries: [...entries],
    accounts: groupSubscriptions(entries, signingIn, notices),
    signingIn: [...signingIn],
    notices: [...notices],
  }
}

function isPlan(group: SubscriptionAccountGroup): boolean {
  return group.kind === 'chatgpt' || (group.kind === 'subscription' && group.provider !== 'codex')
}

export function needsBackupAccount(groups: readonly SubscriptionAccountGroup[]): boolean {
  return groups.some(
    (group) =>
      isPlan(group) &&
      !groups.some(
        (other) =>
          other.key !== group.key &&
          other.provider !== 'codex' &&
          (other.kind === 'api-key' || other.provider !== group.provider),
      ),
  )
}

export function formatUsagePercent(usage: number | null): string | null {
  if (usage === null) return null
  return `${Math.round(usage * 100)}% used`
}

export function subscriptionAriaLabel(group: SubscriptionAccountGroup): string {
  const usage = formatUsagePercent(group.usage)
  const deviceSummary = group.devices
    .map((device) => `${device.deviceName}: ${device.statusLabel}`)
    .join(', ')
  const title =
    group.label.toLowerCase() === group.providerLabel.toLowerCase()
      ? group.label
      : `${group.providerLabel} ${group.label}`
  const parts = [title, usage ?? group.statusLabel, deviceSummary]
  return parts.join(', ')
}
