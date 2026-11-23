import type { ApprovalRequest } from '../../shared/approvals'
import { formatCountdown } from './countdown'
import { useDecision } from './useDecision'

const TARGET_LABEL: Record<ApprovalRequest['kind'], string> = {
  exec: 'Directory',
  plugin: 'Tool',
}

interface ApprovalCardProps {
  readonly request: ApprovalRequest
  readonly now: number
  readonly canResolve: boolean
}

export function ApprovalCard({ request, now, canResolve }: ApprovalCardProps) {
  const { sending, confirming, error, destructive, decide } = useDecision(request)
  const expired = request.expiresAtMs !== null && request.expiresAtMs <= now
  const disabled = sending || expired || !canResolve

  return (
    <li className="approval-card" data-destructive={destructive || undefined}>
      <header className="approval-header">
        <span>
          <span className="approval-agent">{request.agentId ?? 'Unknown agent'}</span>
          {request.sessionKey && <span className="approval-session"> {request.sessionKey}</span>}
        </span>
        {request.expiresAtMs !== null && (
          <span className="approval-countdown">{formatCountdown(request.expiresAtMs, now)}</span>
        )}
      </header>
      <pre className="approval-action">
        <code>{request.action}</code>
      </pre>
      {request.detail && <p className="approval-detail">{request.detail}</p>}
      <dl className="approval-meta">
        {request.target && (
          <>
            <dt>{TARGET_LABEL[request.kind]}</dt>
            <dd>
              <code>{request.target}</code>
            </dd>
          </>
        )}
        {request.severity && (
          <>
            <dt>Severity</dt>
            <dd>{request.severity}</dd>
          </>
        )}
      </dl>
      {destructive && (
        <p className="approval-warning">This looks destructive. Check it before approving.</p>
      )}
      <div className="approval-buttons">
        <button type="button" disabled={disabled} onClick={() => void decide('allow-once')}>
          {confirming ? 'Approve anyway?' : 'Approve once'}
        </button>
        <button type="button" disabled={disabled} onClick={() => void decide('deny')}>
          Deny
        </button>
      </div>
      {error && (
        <p className="approval-error" role="alert">
          {error}
        </p>
      )}
    </li>
  )
}
