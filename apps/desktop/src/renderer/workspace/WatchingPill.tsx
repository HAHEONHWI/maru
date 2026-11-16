import { useState } from 'react'
import type { RunControl, SessionKey } from '../../shared/runs'
import { Icon } from '../assistant/icons'

/** Floating watching / take-control control for a run pane (spec 0013). */
export function WatchingPill({
  sessionKey,
  control,
  onChange,
}: {
  sessionKey: SessionKey
  control: RunControl
  onChange: (control: RunControl) => void
}) {
  const [pending, setPending] = useState(false)
  const watching = control === 'watching'

  async function toggle() {
    if (pending) return
    setPending(true)
    const next = watching ? 'control' : 'watching'
    onChange(await window.maru.runs.setControl(sessionKey, next).catch(() => control))
    setPending(false)
  }

  return (
    <div className="watching-pill" role="status">
      <span className="watching-pill-state">
        <Icon name="eye" size={14} />
        {watching ? 'Watching' : 'You have control'}
      </span>
      <button
        type="button"
        className="watching-pill-action"
        aria-pressed={!watching}
        aria-disabled={pending || undefined}
        onClick={() => void toggle()}
      >
        {watching ? 'Take control' : 'Release'}
      </button>
    </div>
  )
}
