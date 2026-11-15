import { DEFAULT_OPERATOR_SCOPES } from '@chaeyn/maru-openclaw-bridge'

export const OPERATOR_ADMIN_SCOPE = 'operator.admin'

/** How often to retry a full-scope connect while running on approved scopes. */
export const SCOPE_UPGRADE_RETRY_MS = 5 * 60 * 1000

export type ScopeUpgrade = {
  requestId: string | null
  missingScopes: readonly string[]
}

export function missingScopes(requested: readonly string[], approved: readonly string[]): string[] {
  const have = new Set(approved)
  return requested.filter((scope) => !have.has(scope))
}

/**
 * True when a saved device token has scopes and the connect asked for more
 * (typically `operator.admin`). First-time pairing has no approved scopes.
 */
export function canFallBackToApprovedScopes(
  approved: readonly string[] | null | undefined,
  requested: readonly string[] = DEFAULT_OPERATOR_SCOPES,
): approved is readonly string[] {
  return (
    Array.isArray(approved) && approved.length > 0 && missingScopes(requested, approved).length > 0
  )
}

export function scopeUpgradeFrom(
  approved: readonly string[],
  requestId: string | null,
  requested: readonly string[] = DEFAULT_OPERATOR_SCOPES,
): ScopeUpgrade {
  return { requestId, missingScopes: missingScopes(requested, approved) }
}

/** Non-blocking banner / status copy while connected without `operator.admin`. */
export function scopeUpgradeNotice(requestId: string | null): string {
  return `Routine and memory editing need operator.admin approval — request ${requestId ?? 'unknown'}`
}

export { DEFAULT_OPERATOR_SCOPES }
