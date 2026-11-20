import { CONNECTION_STATE_LABEL, type ServerConnection } from '../../shared/server-connectors'
import { connectionSummary, STATE_TONE, type Notice } from './connectorView'

export function StatusLine({ notice }: { notice: Notice }) {
  return (
    <p
      className="status-line"
      data-tone={notice.tone}
      role={notice.tone === 'error' ? 'alert' : 'status'}
    >
      <span className="status-line-dot" aria-hidden="true" />
      <span>{notice.text}</span>
    </p>
  )
}

export function ConnectionStateLine({ connection }: { connection: ServerConnection }) {
  return (
    <span className="connector-state" data-state={connection.state}>
      <span
        className="connector-state-dot"
        data-tone={STATE_TONE[connection.state]}
        aria-hidden="true"
      />
      {connection.state === 'loading' && <span className="spinner" aria-hidden="true" />}
      <span className="connector-state-label">{CONNECTION_STATE_LABEL[connection.state]}</span>
      <span className="connector-state-detail">{connectionSummary(connection)}</span>
    </span>
  )
}
