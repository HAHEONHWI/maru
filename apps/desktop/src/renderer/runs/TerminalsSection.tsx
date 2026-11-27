import { useId } from 'react'
import type { SessionKey } from '../../shared/runs'
import { locationLabel } from './format'
import { useRuns } from './useRuns'
import { useT } from '../i18n'

export function LocationBadge({ label }: { label: string }) {
  return <span className="runs-badge runs-location">{label}</span>
}

export function TerminalsSection({ onOpen }: { onOpen: (key: SessionKey) => void }) {
  const t = useT()
  const headingId = useId()
  const { listing } = useRuns()
  if (!listing || listing.terminals.length === 0) return null
  return (
    <section className="runs-section" aria-labelledby={headingId}>
      <h2 id={headingId} className="runs-section-title">
        {t('runs.terminals')}
      </h2>
      <ul className="runs-list">
        {listing.terminals.map((terminal) => (
          <li key={terminal.key}>
            <button type="button" className="runs-row" onClick={() => onOpen(terminal.key)}>
              <span className="runs-row-head">
                <span className="runs-row-name">{terminal.name}</span>
                <span className="runs-badges">
                  <LocationBadge label={locationLabel(listing.locations, terminal.location)} />
                </span>
              </span>
              {terminal.cwd && <span className="runs-row-detail">{terminal.cwd}</span>}
              {!terminal.persistent && <span className="runs-row-meta">{t('runs.notKept')}</span>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
