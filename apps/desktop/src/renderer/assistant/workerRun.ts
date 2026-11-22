import type { RunsListing, SessionKey } from '../../shared/runs'

export function workerRunKey(listing: RunsListing | null, workerId: string): SessionKey | null {
  const matches = listing?.runs.filter((run) => run.id === workerId) ?? []
  return (matches.find((run) => run.live) ?? matches[0])?.key ?? null
}
