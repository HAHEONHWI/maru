import { t } from './i18n'
import {
  SUBSCRIPTION_ENGINE_LIST,
  extractAccountEmail,
  isAgentStorageEngine,
  statusPresentation,
  type HttpProvider,
  type ServerAccountEntry,
  type SubscriptionAccountGroup,
  type SubscriptionActionInput,
  type SubscriptionDeviceState,
  type SubscriptionEngine,
  type SubscriptionsSnapshot,
} from './subscriptions'

const SHORT_NAMES: Readonly<Record<string, string>> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Google',
  xai: 'xAI',
  openrouter: 'OpenRouter',
  'openai-compatible': 'OpenAI-compatible',
  claude: 'Claude',
  chatgpt: 'ChatGPT',
  codex: 'Codex',
  copilot: 'GitHub Copilot',
  kiro: 'Kiro',
  auggie: 'Auggie',
  grok: 'Grok',
  antigravity: 'Antigravity',
  cursor: 'Cursor',
}

const BLOCKING_STATUS = new Set([
  'needs-sign-in',
  'signed-out',
  'unusable',
  'plan-sharing-not-granted',
])

const READY_STATUS = new Set(['signed-in', 'ok', 'usage-limit-reached'])

export type ProviderKind = 'subscription' | 'api-key'

export type ProviderRowName = {
  readonly providerKey: string
  readonly title: string
  readonly qualifier: string | null
  readonly kind: ProviderKind
  readonly kindLabel: string
  readonly kindLine: string
}

export type RowMeter =
  | { readonly kind: 'ring'; readonly used: number | null; readonly empty: boolean }
  | { readonly kind: 'status'; readonly text: string }

export type ConnectItem = {
  readonly id: string
  readonly group: 'subscription' | 'api'
  readonly label: string
  readonly kind: 'chatgpt' | 'subscription' | 'api-key'
  readonly engine?: SubscriptionEngine
  readonly provider?: HttpProvider
  readonly needsBaseUrl: boolean
  readonly keywords?: readonly string[]
}

export function shortProviderName(provider: string): string {
  if (provider === 'openai-compatible') return t('models.provider.openaiCompatible')
  return SHORT_NAMES[provider] ?? t('models.provider.account')
}

export function derivedAccountLabel(provider: string): string {
  return SHORT_NAMES[provider] ?? 'Account'
}

export function providerRowNames(groups: readonly SubscriptionAccountGroup[]): ProviderRowName[] {
  const keys = groups.map(providerKeyOf)
  const counts = new Map<string, number>()
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1)
  return groups.map((group, index) => {
    const providerKey = keys[index] ?? providerKeyOf(group)
    const title = shortProviderName(nameKeyOf(group))
    const qualifier = (counts.get(providerKey) ?? 0) > 1 ? qualifierOf(group, title) : null
    const kind: ProviderKind = group.kind === 'api-key' ? 'api-key' : 'subscription'
    const kindLabel = t(kind === 'api-key' ? 'models.kind.apiKey' : 'models.kind.subscription')
    return {
      providerKey,
      title,
      qualifier,
      kind,
      kindLabel,
      kindLine: qualifier ? `${kindLabel} · ${qualifier}` : kindLabel,
    }
  })
}

export function rowMeter(group: SubscriptionAccountGroup): RowMeter {
  const blocking = group.devices.find((device) => BLOCKING_STATUS.has(device.status))
  const ready = group.devices.some(
    (device) => READY_STATUS.has(device.status) || device.status === 'unknown',
  )
  if (blocking && !ready) {
    const error = blocking.error
    return {
      kind: 'status',
      text:
        error && group.usage === null
          ? error
          : statusPresentation({
              kind: group.kind,
              status: blocking.status,
              engine: blocking.engine ?? undefined,
            }).label,
    }
  }
  const failed = group.devices.find((device) => device.error)
  if (failed?.error && group.usage === null && group.kind !== 'api-key' && !ready) {
    return { kind: 'status', text: failed.error }
  }
  const empty = group.kind === 'api-key' || group.usage === null
  return { kind: 'ring', used: empty ? null : group.usage, empty }
}

export function deviceActionInput(
  device: SubscriptionDeviceState,
  intent?: 'remove',
): SubscriptionActionInput {
  return {
    serverId: device.serverId,
    accountId: device.accountId,
    ...(device.engine && isAgentStorageEngine(device.engine) ? { engine: device.engine } : {}),
    ...(intent === 'remove' ? { intent: 'remove' as const } : {}),
  }
}

export function canSignInAgain(group: SubscriptionAccountGroup): boolean {
  return group.kind !== 'api-key' && !group.devices.some((device) => device.signingIn)
}

export function canSignOut(group: SubscriptionAccountGroup): boolean {
  return (
    group.kind !== 'api-key' && !group.devices.every((device) => device.status === 'signed-out')
  )
}

export function signInTarget(group: SubscriptionAccountGroup): SubscriptionDeviceState | null {
  if (group.kind === 'api-key') return null
  return (
    group.devices.find((device) => !READY_STATUS.has(device.status)) ?? group.devices[0] ?? null
  )
}

export function connectedServer(snapshot: SubscriptionsSnapshot) {
  return snapshot.servers.find((server) => server.connected) ?? null
}

export function nextAccountId(prefix: string, taken: ReadonlySet<string>): string {
  const slug = prefix
    .toLowerCase()
    .replace(/[^a-z0-9._:-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/-+$/g, '')
  const base = (slug.length > 0 ? slug : 'account').slice(0, 120)
  if (!taken.has(base)) return base
  let count = 2
  while (taken.has(`${base}-${String(count)}`)) count += 1
  return `${base}-${String(count)}`.slice(0, 128)
}

export function takenAccountIds(entries: readonly ServerAccountEntry[]): Set<string> {
  return new Set(entries.map((entry) => entry.account.id))
}

const API_PROVIDERS: readonly { readonly id: HttpProvider; readonly needsBaseUrl: boolean }[] = [
  { id: 'anthropic', needsBaseUrl: false },
  { id: 'openai', needsBaseUrl: false },
  { id: 'google', needsBaseUrl: false },
  { id: 'xai', needsBaseUrl: false },
  { id: 'openrouter', needsBaseUrl: false },
  { id: 'openai-compatible', needsBaseUrl: true },
]

export type ProviderCard =
  | {
      readonly kind: 'row'
      readonly group: SubscriptionAccountGroup
      readonly name: ProviderRowName
    }
  | {
      readonly kind: 'chatgpt'
      readonly key: string
      readonly chats: readonly PlanAccountRow[]
      readonly workers: readonly PlanAccountRow[]
    }

export type PlanAccountRow = {
  readonly group: SubscriptionAccountGroup
  readonly title: string
  readonly menuTitle: string
  readonly detail: string
}

export function isChatGptPlanGroup(group: SubscriptionAccountGroup): boolean {
  return group.kind === 'chatgpt' || (group.kind === 'subscription' && group.provider === 'codex')
}

export function providerCards(groups: readonly SubscriptionAccountGroup[]): ProviderCard[] {
  const names = providerRowNames(groups)
  const cards: ProviderCard[] = []
  const chats: PlanAccountRow[] = []
  const workers: PlanAccountRow[] = []
  let planAt = -1
  groups.forEach((group, index) => {
    const name = names[index]
    if (!name) return
    if (!isChatGptPlanGroup(group)) {
      cards.push({ kind: 'row', group, name })
      return
    }
    if (planAt < 0) planAt = cards.length
    const devices = group.devices.map((device) => device.deviceName).join(', ')
    if (group.kind === 'chatgpt') {
      chats.push({
        group,
        title: name.qualifier ?? name.title,
        menuTitle: name.qualifier ? `${name.title} · ${name.qualifier}` : name.title,
        detail: devices,
      })
    } else {
      workers.push({
        group,
        title: name.qualifier ? `${name.title} · ${name.qualifier}` : name.title,
        menuTitle: name.qualifier ? `${name.title} · ${name.qualifier}` : name.title,
        detail: devices,
      })
    }
  })
  if (planAt >= 0) cards.splice(planAt, 0, { kind: 'chatgpt', key: 'chatgpt-plan', chats, workers })
  return cards
}

export function planStepReady(rows: readonly PlanAccountRow[]): boolean {
  return rows.some((row) => row.group.devices.some((device) => READY_STATUS.has(device.status)))
}

export function idlePlanDevice(
  snapshot: SubscriptionsSnapshot,
  match: (group: SubscriptionAccountGroup) => boolean,
): SubscriptionDeviceState | null {
  for (const group of snapshot.accounts) {
    if (!match(group)) continue
    const idle = group.devices.find(
      (device) =>
        device.status !== 'signed-in' &&
        device.status !== 'ok' &&
        device.status !== 'usage-limit-reached',
    )
    if (idle) return idle
  }
  return null
}

function subscriptionItems(): ConnectItem[] {
  const items: ConnectItem[] = []
  for (const spec of SUBSCRIPTION_ENGINE_LIST) {
    if (spec.id === 'codex') continue
    items.push({
      id: spec.id,
      group: 'subscription',
      label: derivedAccountLabel(spec.id),
      kind: 'subscription',
      engine: spec.id,
      needsBaseUrl: false,
    })
    if (spec.id === 'claude') {
      items.push({
        id: 'chatgpt',
        group: 'subscription',
        label: 'ChatGPT',
        kind: 'chatgpt',
        needsBaseUrl: false,
        keywords: ['codex', 'gpt'],
      })
    }
  }
  return items
}

export const CONNECT_ITEMS: readonly ConnectItem[] = [
  ...subscriptionItems(),
  ...API_PROVIDERS.map((item): ConnectItem => ({
    id: item.id,
    group: 'api',
    label: derivedAccountLabel(item.id),
    kind: 'api-key',
    provider: item.id,
    needsBaseUrl: item.needsBaseUrl,
  })),
]

export function filterConnectItems(items: readonly ConnectItem[], query: string): ConnectItem[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return [...items]
  return items.filter(
    (item) =>
      item.label.toLowerCase().includes(needle) ||
      (item.keywords ?? []).some((word) => word.includes(needle)) ||
      shortProviderName(item.provider ?? item.engine ?? item.id)
        .toLowerCase()
        .includes(needle),
  )
}

export function sameConnectProvider(group: SubscriptionAccountGroup, item: ConnectItem): boolean {
  if (item.kind === 'chatgpt') return group.kind === 'chatgpt'
  if (item.kind === 'subscription')
    return group.kind === 'subscription' && group.provider === item.engine
  return group.kind === 'api-key' && group.provider === item.provider
}

function providerKeyOf(group: SubscriptionAccountGroup): string {
  if (group.kind === 'api-key') return `api:${group.provider}`
  return nameKeyOf(group)
}

function nameKeyOf(group: SubscriptionAccountGroup): string {
  if (group.kind === 'chatgpt') return 'chatgpt'
  return String(group.provider)
}

function qualifierOf(group: SubscriptionAccountGroup, title: string): string | null {
  const email = emailOf(group)
  if (email) return email
  const label = group.label.trim()
  if (!label || label.toLowerCase() === title.toLowerCase()) return null
  if (extractAccountEmail(label)) return null
  return label
}

function emailOf(group: SubscriptionAccountGroup): string | null {
  if (group.identity?.includes('@')) return group.identity
  return extractAccountEmail(group.label)
}
