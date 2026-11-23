import type { ApprovalRequest } from '../../shared/approvals'
import { formatCountdown } from './countdown'
import { useApprovals, useNow } from './useApprovals'
import { useDecision } from './useDecision'

/** The requests waiting in the open conversation, above the composer, so they can be answered with the side panel closed. */
export function ApprovalDock({
  sessionKey,
  botName,
}: {
  readonly sessionKey: string
  readonly botName: string | null
}) {
  const snapshot = useApprovals()
  const now = useNow(1000)
  const pending = (snapshot?.pending ?? []).filter((request) => request.sessionKey === sessionKey)
  if (pending.length === 0) return null

  return (
    <div className="approval-dock" role="group" aria-label="Waiting for your approval">
      {pending.map((request) => (
        <ApprovalPrompt
          key={request.id}
          request={request}
          now={now}
          canResolve={snapshot?.state === 'connected'}
          botName={botName}
        />
      ))}
    </div>
  )
}

function ApprovalPrompt({
  request,
  now,
  canResolve,
  botName,
}: {
  readonly request: ApprovalRequest
  readonly now: number
  readonly canResolve: boolean
  readonly botName: string | null
}) {
  const { sending, confirming, error, destructive, decide } = useDecision(request)
  const expired = request.expiresAtMs !== null && request.expiresAtMs <= now
  const disabled = sending || expired || !canResolve

  return (
    <section className="approval-prompt" data-destructive={destructive || undefined}>
      <header className="approval-prompt-head">
        <span className="approval-prompt-title">
          {botName ? `${botName} is waiting for your approval` : 'Waiting for your approval'}
        </span>
        {request.expiresAtMs !== null && (
          <span className="approval-countdown">{formatCountdown(request.expiresAtMs, now)}</span>
        )}
      </header>
      <pre className="approval-action approval-prompt-action">
        <code>{request.detail ?? request.action}</code>
      </pre>
      {destructive && (
        <p className="approval-warning">This looks destructive. Check it before approving.</p>
      )}
      <div className="approval-prompt-actions">
        <button
          type="button"
          className="text-button"
          disabled={disabled}
          onClick={() => void decide('deny')}
        >
          Deny
        </button>
        <button
          type="button"
          className="text-button"
          data-variant="primary"
          disabled={disabled}
          onClick={() => void decide('allow-once')}
        >
          {confirming ? 'Approve anyway?' : 'Approve once'}
        </button>
      </div>
      {error && (
        <p className="approval-error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
