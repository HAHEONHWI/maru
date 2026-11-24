import { useState } from 'react'
import { Icon } from './icons'
import { formatTime } from './timeline'
import type { ExchangeItem } from './exchangeFold'
import './exchange-row.css'

export function ExchangeRow({ item }: { item: ExchangeItem }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="exchange-row" data-state={open ? 'open' : 'closed'}>
      <button
        type="button"
        className="exchange-row-toggle"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} />
        <span className="exchange-row-label">{item.label}</span>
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
