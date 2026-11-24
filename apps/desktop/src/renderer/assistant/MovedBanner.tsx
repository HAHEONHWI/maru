import { useState } from 'react'
import {
  maruServerMovedText,
  type MaruServerApi,
  type MaruServerMoved,
} from '../../shared/connection'

/**
 * The old main device answered `moved`. The app follows only after this one press, and saves the
 * address only after a hello on it succeeds (spec 0038, How other paired apps learn the new address).
 */
export function MovedBanner({
  moved,
  api,
  onChooseReach,
}: {
  moved: MaruServerMoved
  api: MaruServerApi | null
  onChooseReach(): void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const address = moved.address
  const switchTo = async (url: string) => {
    if (!api) return
    setBusy(true)
    setError(null)
    const result = await api.move({ kind: 'address', url })
    setBusy(false)
    if (!result.ok) setError(result.error)
  }
  return (
    <div className="connection-banner moved-banner" role="status" data-kind="moved">
      <span className="connection-dot" aria-hidden="true" />
      <span className="connection-text" title={maruServerMovedText(moved)}>
        {maruServerMovedText(moved)}
        {error && <span className="connection-action"> {error}</span>}
      </span>
      {address && api ? (
        <button
          type="button"
          className="link-button connection-link"
          disabled={busy}
          title={`Check ${address} and connect to it`}
          onClick={() => void switchTo(address)}
        >
          {busy ? 'Checking…' : 'Switch'}
        </button>
      ) : (
        <button type="button" className="link-button connection-link" onClick={onChooseReach}>
          Choose how to reach it
        </button>
      )}
    </div>
  )
}
