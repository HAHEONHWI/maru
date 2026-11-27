import { useId, useState } from 'react'
import { Icon } from '../assistant/icons'
import { Hint } from '../assistant/ui'
import { useT } from '../i18n'
import type { ArtifactPageError } from './artifactPageErrors'
import './ArtifactErrorBar.css'

export function ArtifactErrorBar({
  errors,
  onAskFix,
  askUnavailableReason = null,
}: {
  errors: readonly ArtifactPageError[]
  onAskFix(): void
  askUnavailableReason?: string | null
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const listId = useId()
  const count = errors.length

  return (
    <div className="artifact-error-bar">
      <div className="artifact-error-bar-row">
        <Icon name="alert" size={14} />
        <span className="artifact-error-bar-count">{t('browser.errors.count', { count })}</span>
        <div className="artifact-error-bar-actions">
          <button
            type="button"
            className="artifact-error-bar-button"
            aria-expanded={open}
            aria-controls={listId}
            onClick={() => setOpen((current) => !current)}
          >
            {open ? t('browser.errors.hide') : t('browser.errors.show')}
          </button>
          {askUnavailableReason ? (
            <Hint label={askUnavailableReason} side="bottom">
              <button
                type="button"
                className="artifact-error-bar-button"
                aria-label={t('browser.errors.askFixUnavailable', { reason: askUnavailableReason })}
                aria-disabled="true"
              >
                {t('browser.errors.askFix')}
              </button>
            </Hint>
          ) : (
            <button type="button" className="artifact-error-bar-button" onClick={onAskFix}>
              {t('browser.errors.askFix')}
            </button>
          )}
        </div>
      </div>
      {open && (
        <ul className="artifact-error-list" id={listId}>
          {errors.map((error, index) => (
            <li
              key={`${error.kind}:${String(index)}`}
              className="artifact-error-item"
              data-kind={error.kind}
            >
              {error.text}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
