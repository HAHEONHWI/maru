import { useRef, useState } from 'react'
import type { ApprovalDecision, ResolveResult } from '../../shared/approvals'
import type { RunCard as RunCardData, Message } from '../../shared/assistant'
import type { MaruBridge } from '../../shared/bridge'
import { ServerWorkerTerminal } from './ServerWorkerTerminal'
import './run-card.css'

const FAILURE: Record<Extract<ResolveResult, { ok: false }>['reason'], string> = {
  'not-pending': 'This command is no longer waiting.',
  'already-resolved': 'Another client already answered this card.',
  failed: 'Could not run the command.',
}

function approvalsApi() {
  return (window as { maru?: Partial<MaruBridge> }).maru?.approvals
}

function stateOf(card: RunCardData): 'open' | 'running' | 'ran' | 'failed' | 'dismissed' {
  if (card.outcome !== null) return card.outcome.by
  return card.exec ? 'running' : 'open'
}

export function RunCard({ message, card }: { message: Message; card: RunCardData }) {
  const [sending, setSending] = useState<ApprovalDecision | null>(null)
  const [error, setError] = useState<string | null>(null)
  const once = useRef(false)
  const state = stateOf(card)
  const open = state === 'open'
  const running = state === 'running' && card.exec !== null

  const decide = (decision: ApprovalDecision) => {
    if (!open || once.current) return
    const api = approvalsApi()
    if (!api) {
      setError('Approvals are not available in this window.')
      return
    }
    once.current = true
    setSending(decision)
    setError(null)
    void api
      .resolve(card.approval, decision)
      .then((result) => {
        if (result.ok) return
        once.current = false
        setSending(null)
        setError(result.message ?? FAILURE[result.reason])
      })
      .catch((cause: unknown) => {
        once.current = false
        setSending(null)
        setError(cause instanceof Error ? cause.message : FAILURE.failed)
      })
  }

  return (
    <article
      className="run-card"
      data-message-id={message.id}
      data-state={state}
      aria-label={card.reason}
    >
      <header className="run-card-head">
        <span className="run-card-title">{card.reason}</span>
        {card.outcome?.by === 'ran' || card.outcome?.by === 'failed' ? (
          <span className="run-card-state">Exit {card.outcome.exitCode}</span>
        ) : null}
        {card.outcome?.by === 'dismissed' ? (
          <span className="run-card-state">Dismissed</span>
        ) : null}
        {running ? <span className="run-card-state">Waiting for your answer</span> : null}
      </header>
      <pre className="run-card-command">{card.command}</pre>
      {running && card.exec ? (
        <div className="run-card-terminal">
          <ServerWorkerTerminal
            agentId={message.senderId ?? ''}
            workerId={card.exec}
            execId={card.exec}
            label={`Terminal for ${card.reason}`}
            screenLabel={`Terminal for ${card.command}`}
            controlRequest="control"
            onControlChange={() => undefined}
            onError={setError}
          />
        </div>
      ) : null}
      {card.device && open ? (
        <p className="run-card-note">
          Opens in a terminal on your device. What you type there stays out of the chat.
        </p>
      ) : null}
      {open ? (
        <div className="run-card-actions">
          <button
            type="button"
            className="text-button"
            disabled={sending !== null}
            onClick={() => decide('deny')}
          >
            {sending === 'deny' ? 'Dismissing…' : 'Dismiss'}
          </button>
          <button
            type="button"
            className="text-button"
            data-variant="primary"
            disabled={sending !== null}
            onClick={() => decide('allow-once')}
          >
            {sending === 'allow-once' ? 'Running…' : card.device ? 'Run in terminal' : 'Run'}
          </button>
        </div>
      ) : null}
      {error ? (
        <p className="run-card-error" role="alert">
          {error}
        </p>
      ) : null}
    </article>
  )
}
