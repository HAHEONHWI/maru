import { useEffect, useRef, useState } from 'react'
import type { RunControl } from '../../shared/runs'
import { Icon } from '../assistant/icons'
import { Hint } from '../assistant/ui'
import {
  watchingPillDensity,
  watchingPillLabels,
  type WatchingPillDensity,
} from './watchingPillChrome'

/**
 * Floating watching / take-control control (spec 0013). Run panes and the
 * bot computer takeover (spec 0018) share it; `request` asks the owner to
 * switch and resolves to the control state that actually took effect.
 */
export function WatchingPill({
  control,
  request,
  onChange,
}: {
  control: RunControl
  request: (next: RunControl) => Promise<RunControl>
  onChange: (control: RunControl) => void
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const [density, setDensity] = useState<WatchingPillDensity>('full')
  const [pending, setPending] = useState(false)
  const watching = control === 'watching'
  const labels = watchingPillLabels(control, density)

  useEffect(() => {
    const pane = rootRef.current?.parentElement
    if (!pane) return

    const update = () => setDensity(watchingPillDensity(pane.clientWidth))
    update()
    const observer = new ResizeObserver(update)
    observer.observe(pane)
    return () => observer.disconnect()
  }, [])

  async function toggle() {
    if (pending) return
    setPending(true)
    const next = watching ? 'control' : 'watching'
    onChange(await request(next).catch(() => control))
    setPending(false)
  }

  const action = (
    <button
      type="button"
      className="watching-pill-action"
      aria-label={labels.actionName}
      aria-pressed={!watching}
      aria-disabled={pending || undefined}
      onClick={() => void toggle()}
    >
      {labels.actionVisible}
    </button>
  )

  return (
    <div
      ref={rootRef}
      className="watching-pill"
      data-density={density}
      role="status"
      aria-label={labels.stateName}
    >
      <span className="watching-pill-state">
        <Icon name="eye" size={14} />
        {labels.stateVisible}
      </span>
      {density === 'compact' ? <Hint label={labels.actionName}>{action}</Hint> : action}
    </div>
  )
}
