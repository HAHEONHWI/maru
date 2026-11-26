import {
  type ServerConnection,
  type ServerConnectionState,
  type ServerConnectorResult,
} from '../../shared/server-connectors'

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
    : at.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

export function connectionSummary(connection: ServerConnection): string {
  switch (connection.state) {
    case 'connected': {
      const count = `${String(connection.tools.length)} ${connection.tools.length === 1 ? 'tool' : 'tools'}`
      const when = checkedAt(connection.toolsFetchedAt)
      const summary = when ? `${count} · checked ${when}` : count
      return connection.detail ? `${summary} · ${connection.detail}` : summary
    }
    case 'loading':
      return 'Connecting and listing tools…'
    case 'needs_auth':
      return connection.detail ?? 'Sign in to use this account.'
    case 'needs_permission': {
      const missing = connection.detail ?? connection.lastError
      return missing ? `Missing permission: ${missing}` : 'The service refused a permission.'
    }
    case 'error':
      return connection.lastError ?? connection.detail ?? 'The service could not be reached.'
    case 'disabled':
      return 'Hidden from bots while the connector is off.'
  }
}
