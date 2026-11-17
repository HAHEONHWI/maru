import { describe, expect, it } from 'vitest'
import { accountStatusLabel, accountStatusTone, modelAccountsAccess } from './model-accounts'

describe('modelAccountsAccess', () => {
  it('allows manage when admin and methods exist', () => {
    expect(
      modelAccountsAccess(
        ['operator.read', 'operator.admin'],
        ['models.authStatus', 'models.authSetApiKey'],
      ),
    ).toEqual({ canManage: true })
  })

  it('explains read-only without admin', () => {
    const access = modelAccountsAccess(['operator.read'], ['models.authStatus'])
    expect(access.canManage).toBe(false)
    if (!access.canManage) expect(access.reason).toMatch(/operator.admin/)
  })

  it('explains missing Gateway methods', () => {
    const access = modelAccountsAccess(['operator.admin'], ['chat.send'])
    expect(access.canManage).toBe(false)
    if (!access.canManage) expect(access.reason).toMatch(/does not advertise/)
  })
})

describe('account status helpers', () => {
  it('maps tones and labels', () => {
    expect(accountStatusTone('ok')).toBe('ok')
    expect(accountStatusTone('expiring')).toBe('pending')
    expect(accountStatusTone('expired')).toBe('error')
    expect(accountStatusLabel('ok')).toBe('Connected')
    expect(accountStatusLabel('failed')).toBe('Failed')
  })
})
