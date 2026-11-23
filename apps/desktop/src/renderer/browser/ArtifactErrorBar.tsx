import { useId, useState } from 'react'
import { Icon } from '../assistant/icons'
import { Hint } from '../assistant/ui'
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
  const [open, setOpen] = useState(false)
  const listId = useId()
  const count = errors.length
  const noun = count === 1 ? 'error' : 'errors'

  return (
    <div className="artifact-error-bar">
      <div className="artifact-error-bar-row">
        <Icon name="alert" size={14} />
        <span className="artifact-error-bar-count">{`This page reported ${String(count)} ${noun}`}</span>
        <div className="artifact-error-bar-actions">
          <button
            type="button"
            className="artifact-error-bar-button"
            aria-expanded={open}
            aria-controls={listId}
            onClick={() => setOpen((current) => !current)}
          >
            {open ? 'Hide' : 'Show'}
          </button>
          {askUnavailableReason ? (
            <Hint label={askUnavailableReason} side="bottom">
              <button
                type="button"
                className="artifact-error-bar-button"
                aria-label={`Ask the bot to fix it. ${askUnavailableReason}`}
                aria-disabled="true"
              >
                Ask the bot to fix it
              </button>
            </Hint>
          ) : (
            <button type="button" className="artifact-error-bar-button" onClick={onAskFix}>
              Ask the bot to fix it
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
