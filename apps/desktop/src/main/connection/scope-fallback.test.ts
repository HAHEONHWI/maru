import { describe, expect, it } from 'vitest'
import {
  canFallBackToApprovedScopes,
  DEFAULT_OPERATOR_SCOPES,
  missingScopes,
  scopeUpgradeFrom,
  scopeUpgradeNotice,
} from './scope-fallback'

const APPROVED = ['operator.read', 'operator.write', 'operator.approvals'] as const

describe('scope-fallback', () => {
  it('lists scopes the connect asked for that the device does not have', () => {
    expect(missingScopes(DEFAULT_OPERATOR_SCOPES, APPROVED)).toEqual(['operator.admin'])
    expect(missingScopes(DEFAULT_OPERATOR_SCOPES, [...DEFAULT_OPERATOR_SCOPES])).toEqual([])
  })

  it('falls back only when a prior approval exists and the connect asks for more', () => {
    expect(canFallBackToApprovedScopes(APPROVED)).toBe(true)
    expect(canFallBackToApprovedScopes(null)).toBe(false)
    expect(canFallBackToApprovedScopes([])).toBe(false)
    expect(canFallBackToApprovedScopes([...DEFAULT_OPERATOR_SCOPES])).toBe(false)
  })

  it('builds the upgrade notice with the pairing request id', () => {
    expect(scopeUpgradeFrom(APPROVED, 'req-42')).toEqual({
      requestId: 'req-42',
      missingScopes: ['operator.admin'],
    })
    expect(scopeUpgradeNotice('req-42')).toBe(
      'Routine and memory editing need operator.admin approval — request req-42',
    )
    expect(scopeUpgradeNotice(null)).toContain('request unknown')
  })
})
