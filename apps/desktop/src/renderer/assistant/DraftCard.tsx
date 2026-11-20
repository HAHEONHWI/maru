import { useState } from 'react'
import type { DraftDecision, ResolveResult } from '../../shared/approvals'
import type { DraftCard as DraftCardData, DraftPreview, Message } from '../../shared/assistant'
import { formatCountdown } from '../approvals/countdown'
import type { MaruBridge } from '../../shared/bridge'
import { StatusLine } from './connectorStatus'
import type { Notice } from './connectorView'
import { useNow } from './context'
import { Icon, type IconName } from './icons'
import './draft-card.css'

type Shown = 'pending' | 'sent' | 'discarded' | 'expired'

const STATE_LABEL: Record<Shown, string> = {
  pending: 'Draft',
  sent: 'Sent',
  discarded: 'Discarded',
  expired: 'Expired',
}

const STATE_ICON: Record<Shown, IconName> = {
  pending: 'share',
  sent: 'check',
  discarded: 'close',
  expired: 'clock',
}

const FAILURE_TEXT: Record<Extract<ResolveResult, { ok: false }>['reason'], string> = {
  'not-pending': 'This draft is no longer waiting.',
  'already-resolved': 'Another client already answered this draft.',
  failed: 'Could not send your decision.',
}

function shownState(card: DraftCardData, now: number): Shown {
  if (card.state === 'allowed') return 'sent'
  if (card.state === 'denied') return 'discarded'
  if (card.state === 'expired' || card.expiresAt <= now) return 'expired'
  return 'pending'
}

function outcome(shown: Shown, address: string): Notice | null {
  if (shown === 'sent') return { tone: 'ok', text: `Sent from ${address}.` }
  if (shown === 'discarded') return { tone: 'muted', text: 'Discarded. Nothing was sent.' }
  if (shown === 'expired')
    return { tone: 'muted', text: 'Expired before an answer. Nothing was sent.' }
  return null
}

function titleOf(card: DraftCardData): string {
  if (card.preview.form === 'mapped' && card.preview.to) return `Draft to ${card.preview.to}`
  return card.tool ? `Draft for ${card.tool}` : 'Draft'
}

function approvalsApi() {
  return (window as { maru?: Partial<MaruBridge> }).maru?.approvals
}

function MappedPreview({ preview }: { preview: Extract<DraftPreview, { form: 'mapped' }> }) {
  return (
    <>
      <dl className="draft-card-fields">
        <dt>To</dt>
        <dd>{preview.to ?? '—'}</dd>
        {preview.subject !== null && (
          <>
            <dt>Subject</dt>
            <dd>{preview.subject}</dd>
          </>
        )}
      </dl>
      <div className="draft-card-body" aria-label="Message">
        {preview.body ?? ''}
      </div>
      {preview.attachments.length > 0 && (
        <ul className="draft-card-attachments" aria-label="Attachments">
          {preview.attachments.map((name, index) => (
            <li key={`${String(index)}-${name}`}>
              <Icon name="paperclip" size={12} />
              <span>{name}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

function TablePreview({ preview }: { preview: Extract<DraftPreview, { form: 'table' }> }) {
  return (
    <table className="draft-card-table" aria-label="Arguments">
      <tbody>
        {preview.rows.map((row) => (
          <tr key={row.name}>
            <th scope="row">{row.name}</th>
            <td>{row.value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function DraftCard({ message, card }: { message: Message; card: DraftCardData }) {
  const now = useNow(card.state === 'pending')
  const [sending, setSending] = useState<DraftDecision | null>(null)
  const [error, setError] = useState<string | null>(null)
  const shown = shownState(card, now)
  const done = outcome(shown, card.address)

  const decide = async (decision: DraftDecision) => {
    const api = approvalsApi()
    if (!api) {
      setError('Approvals are not available in this window.')
      return
    }
    setSending(decision)
    setError(null)
    const result = await api
      .resolve(card.approval, decision)
      .catch((cause: unknown): ResolveResult => ({
        ok: false,
        reason: 'failed',
        message: cause instanceof Error ? cause.message : undefined,
      }))
    setSending(null)
    if (!result.ok)
      setError([FAILURE_TEXT[result.reason], result.message].filter(Boolean).join(' '))
  }

  return (
    <article
      className="draft-card"
      data-message-id={message.id}
      data-state={shown}
      aria-label={titleOf(card)}
    >
      <header className="draft-card-head">
        <span className="draft-card-icon" data-state={shown} aria-hidden="true">
          <Icon name={STATE_ICON[shown]} size={14} />
        </span>
        <span className="draft-card-title">{titleOf(card)}</span>
        <span className="draft-card-state">
          {shown === 'pending' ? formatCountdown(card.expiresAt, now) : STATE_LABEL[shown]}
        </span>
      </header>
      <p className="draft-card-from">
        <span>From</span>
        <code>{card.address}</code>
        {card.tool && <span className="draft-card-tool">{card.tool}</span>}
      </p>
      {card.preview.form === 'mapped' ? (
        <MappedPreview preview={card.preview} />
      ) : (
        <TablePreview preview={card.preview} />
      )}
      {card.review && <p className="draft-card-review">Review: {card.review}</p>}
      {shown === 'pending' ? (
        <>
          <div className="draft-card-actions">
            <span className="draft-card-hint">To change it, tell the bot.</span>
            <button
              type="button"
              className="text-button"
              disabled={sending !== null}
              onClick={() => void decide('discard')}
            >
              {sending === 'discard' ? 'Discarding…' : 'Discard'}
            </button>
            <button
              type="button"
              className="text-button"
              data-variant="primary"
              disabled={sending !== null}
              onClick={() => void decide('send')}
            >
              {sending === 'send' ? 'Sending…' : 'Send'}
            </button>
          </div>
          {error && <StatusLine notice={{ tone: 'error', text: error }} />}
        </>
      ) : (
        done && <StatusLine notice={done} />
      )}
    </article>
  )
}
