import type { RunsListing, SessionKey, SessionRef } from '../../shared/runs'

/**
 * Whether a restored terminal/run pane should attach, wait on a location, or
 * show an ended / unavailable state (spec 0013 Layout restore, #117).
 */
export type RestoreSessionStatus =
  | { readonly kind: 'waiting' }
  | { readonly kind: 'ready' }
  | {
      readonly kind: 'reconnecting'
      readonly label: string
      readonly problem: string
    }
  | { readonly kind: 'ended' }
  | { readonly kind: 'unavailable' }

export function restoreSessionStatus(
  listing: RunsListing | null,
  sessionKey: SessionKey,
  sessionRef: SessionRef,
  /** This window just opened the session and `listing` was read before that. */
  opening = false,
): RestoreSessionStatus {
  if (!listing || opening) return { kind: 'waiting' }

  const location = listing.locations.find((entry) => entry.id === sessionRef.location)
  if (location?.problem) {
    return {
      kind: 'reconnecting',
      label: location.label,
      problem: location.problem,
    }
  }

  const present =
    sessionRef.kind === 'term'
      ? listing.terminals.some((terminal) => terminal.key === sessionKey)
      : listing.runs.some((run) => run.key === sessionKey)
  if (present) return { kind: 'ready' }
  if (sessionRef.kind === 'term' && location?.terminalsUnread) return { kind: 'waiting' }

  return sessionRef.kind === 'term' ? { kind: 'ended' } : { kind: 'unavailable' }
}
