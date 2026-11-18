import type { RunsListing, SessionKey } from '../../shared/runs'

/**
 * The Maru run the launcher registered for this Worker (same id), live ones
 * first, across every location Settings → Workspaces knows. Null when Maru
 * has no run for it, for example a Worker on a host that is not a location.
 */
export function workerRunKey(listing: RunsListing | null, workerId: string): SessionKey | null {
  const matches = listing?.runs.filter((run) => run.id === workerId) ?? []
  return (matches.find((run) => run.live) ?? matches[0])?.key ?? null
}
