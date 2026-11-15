/** Session key markers for automation / test runs that clutter Recent. */
export const TEST_SESSION_KEY_MARKERS = [':maru-test-', ':maru-brief-test', ':cron:'] as const

export function isTestSessionKey(sessionKey: string): boolean {
  return TEST_SESSION_KEY_MARKERS.some((marker) => sessionKey.includes(marker))
}

export type FilterSessionListOptions = {
  showTestSessions: boolean
  /** Currently open session stays visible even when the toggle is off. */
  openSessionKey?: string | null
}

/** Drop test/automation sessions unless the toggle is on or the row is open. */
export function filterSessionList<T extends { key: string }>(
  sessions: T[],
  options: FilterSessionListOptions,
): T[] {
  if (options.showTestSessions) return sessions
  const openKey = options.openSessionKey ?? null
  return sessions.filter(
    (session) => !isTestSessionKey(session.key) || session.key === openKey,
  )
}
