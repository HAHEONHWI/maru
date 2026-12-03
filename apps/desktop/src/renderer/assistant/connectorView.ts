import {
  CONNECTION_STATE_KEY,
  type ServerConnection,
  type ServerConnectionState,
  type ServerConnectorResult,
} from '../../shared/server-connectors'
import { formatDateTime, t } from '../i18n'

export type Notice = { tone: 'ok' | 'pending' | 'error' | 'muted'; text: string }

export function resultNotice(result: ServerConnectorResult): Notice {
  return result.ok ? { tone: 'ok', text: result.message } : { tone: 'error', text: result.error }
}

export const STATE_TONE: Record<ServerConnectionState, Notice['tone']> = {
  loading: 'pending',
  connected: 'ok',
  needs_auth: 'pending',
  needs_permission: 'pending',
  error: 'error',
  disabled: 'muted',
}

function checkedAt(value: string | null): string | null {
  if (!value) return null
  const at = new Date(value)
  return Number.isNaN(at.getTime())
    ? null
    : formatDateTime(at, { dateStyle: 'medium', timeStyle: 'short' })
}

export function connectionSummary(connection: ServerConnection): string {
  switch (connection.state) {
    case 'connected': {
      const count = t('connectors.summary.tools', { count: connection.tools.length })
      const when = checkedAt(connection.toolsFetchedAt)
      const summary = when ? t('connectors.summary.checked', { tools: count, when }) : count
      return connection.detail ? `${summary} · ${connection.detail}` : summary
    }
    case 'loading':
      return t('connectors.summary.loading')
    case 'needs_auth':
      return connection.detail ?? t('connectors.summary.needsAuth')
    case 'needs_permission': {
      const missing = connection.detail ?? connection.lastError
      return missing
        ? t('connectors.summary.missingPermission', { missing })
        : t('connectors.summary.refusedPermission')
    }
    case 'error':
      return connection.lastError ?? connection.detail ?? t('connectors.summary.unreachable')
    case 'disabled':
      return t('connectors.summary.disabled')
  }
}

export function attentionLine(connection: ServerConnection): string {
  return `${t(CONNECTION_STATE_KEY[connection.state])} · ${connectionSummary(connection)}`
}
