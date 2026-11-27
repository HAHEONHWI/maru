import { useState } from 'react'
import { useResolvedAppearance } from './agentAppearance'
import { AgentAvatar } from './Avatar'
import { Icon } from './icons'
import { formatTime } from './timeline'
import type { ExchangeItem, ExchangeParty } from './exchangeFold'
import './exchange-row.css'
import { useT } from '../i18n'

function usePartyName(party: ExchangeParty | undefined): string {
  const appearance = useResolvedAppearance(party?.id ?? '', party?.name ?? '')
  if (!party) return ''
  if (party.id === '') return party.name
  const name = appearance.displayName.trim()
  return name.length > 0 ? name : party.name
}

export function ExchangeRow({ item }: { item: ExchangeItem }) {
  useT()
  const [open, setOpen] = useState(false)
  const [left, right] = item.parties
  const leftName = usePartyName(left)
  const rightName = usePartyName(right)
  const shown = [
    left ? { party: left, name: leftName } : null,
    right ? { party: right, name: rightName } : null,
  ].filter((entry): entry is { party: ExchangeParty; name: string } => entry !== null)
  const label = shown.map((entry) => entry.name).join(' ↔ ')
  return (
    <div className="exchange-row" data-state={open ? 'open' : 'closed'}>
      <button
        type="button"
        className="exchange-row-toggle"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
        <span className="exchange-row-label">
          {shown.map((entry, index) => (
            <span key={`${entry.party.id}:${String(index)}`} className="exchange-row-party">
              {index > 0 && <span className="exchange-row-sep">↔</span>}
              {entry.party.id !== '' && (
                <AgentAvatar id={entry.party.id} name={entry.party.name} size="xs" />
              )}
              <span className="exchange-row-name">{entry.name}</span>
            </span>
          ))}
        </span>
      </button>
      {open && (
        <ol className="exchange-row-list">
          {item.lines.map((line) => (
            <li key={line.id} className="exchange-row-line">
              <span className="exchange-row-sender">{line.sender}</span>
              <time className="exchange-row-time" dateTime={new Date(line.timestamp).toISOString()}>
                {formatTime(line.timestamp)}
              </time>
              <p className="exchange-row-text">{line.text}</p>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
