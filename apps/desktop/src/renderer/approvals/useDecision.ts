import { useState } from 'react'
import type { ApprovalDecision, ApprovalRequest, ResolveResult } from '../../shared/approvals'
import { looksDestructive } from './destructive'

type Failure = Extract<ResolveResult, { ok: false }>

const FAILURE_TEXT: Record<Failure['reason'], string> = {
  'not-pending': 'This request is no longer pending.',
  'already-resolved': 'Another client already answered this request.',
  failed: 'Could not send your decision.',
}

/** Sends the answer to one request. A request that looks destructive is approved on the second click. */
export function useDecision(request: ApprovalRequest) {
  const [sending, setSending] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const destructive = looksDestructive(request)

  const decide = async (decision: ApprovalDecision) => {
    if (decision === 'allow-once' && destructive && !confirming) {
      setConfirming(true)
      return
    }
    setConfirming(false)
    setSending(true)
    setError(null)
    const result = await window.maru.approvals
      .resolve(request.id, decision)
      .catch((cause: unknown): ResolveResult => ({
        ok: false,
        reason: 'failed',
        message: cause instanceof Error ? cause.message : undefined,
      }))
    setSending(false)
    if (!result.ok) {
      setError([FAILURE_TEXT[result.reason], result.message].filter(Boolean).join(' '))
    }
  }

  return { sending, confirming, error, destructive, decide }
}
