import { t } from './i18n'
import { models } from './i18n/messages/models'
import { isSlug } from './server-connectors'

export const ACCOUNT_LABEL_REQUIRED = models.en['models.accountLabel.required']

function labelRequired(): { error: string } {
  return { error: t('models.accountLabel.required') }
}

const GOOGLE_GATEWAY = /^https:\/\/google\.maru\.chaeyn\.com\/mcp\/(?:gmail|calendar|drive)\/?$/

export function isGoogleGatewayUrl(url: string): boolean {
  return GOOGLE_GATEWAY.test(url)
}

export function labelFromEmail(email: string): string | null {
  const at = email.indexOf('@')
  if (at <= 0) return null
  const slug = email
    .slice(0, at)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/g, '')
  return isSlug(slug) ? slug : null
}

export function freeAccountLabel(base: string, taken: ReadonlySet<string>): string | null {
  if (!taken.has(base)) return base
  for (let n = 2; n < 100; n += 1) {
    const suffix = `-${String(n)}`
    const stem = base.slice(0, 32 - suffix.length).replace(/-+$/g, '')
    const candidate = `${stem}${suffix}`
    if (isSlug(candidate) && !taken.has(candidate)) return candidate
  }
  return null
}

type LabelTarget = string | { transport: string; url?: string }

export type AccountLabelConnector = {
  id: string
  auth: string
  target: LabelTarget
  connections: readonly { id: string; label: string }[]
}

function gatewayUrl(target: LabelTarget): string {
  if (typeof target === 'string') return target
  return target.transport === 'http' ? (target.url ?? '') : ''
}

export function canLeaveGoogleLabelBlank(connector: AccountLabelConnector): boolean {
  return connector.auth === 'oauth' && isGoogleGatewayUrl(gatewayUrl(connector.target))
}

export function chooseAccountLabel(
  connector: AccountLabelConnector,
  input: { label: string; connection?: string },
  account: string | null,
): { id: string; label: string } | { error: string } {
  if (input.connection) {
    const existing = connector.connections.find((item) => item.id === input.connection)
    if (existing) return { id: existing.id, label: existing.label }
    if (isSlug(input.label)) return { id: input.connection, label: input.label }
  }
  if (isSlug(input.label)) {
    const byLabel = connector.connections.find((item) => item.label === input.label)
    return { id: byLabel?.id ?? `${connector.id}-${input.label}`, label: input.label }
  }
  if (input.label !== '' || !canLeaveGoogleLabelBlank(connector)) {
    return labelRequired()
  }
  if (account === null) return labelRequired()
  const base = labelFromEmail(account)
  if (base === null) return labelRequired()
  const taken = new Set(connector.connections.map((item) => item.label))
  const label = freeAccountLabel(base, taken)
  if (label === null) return labelRequired()
  return { id: `${connector.id}-${label}`, label }
}
