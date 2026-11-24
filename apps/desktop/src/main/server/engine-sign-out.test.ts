import { describe, expect, it } from 'vitest'
import { engineRowVisibility, engineSignOutParams } from './engine-sign-out'

describe('engine sign-out', () => {
  it('disconnects the agent and drops the sealed engine token', () => {
    expect(engineSignOutParams('codex', 'device-1', 'disc', 'rm')).toEqual({
      disconnect: { device: 'device-1', name: 'codex', key: 'disc' },
      remove: { id: 'engine:codex', key: 'rm' },
    })
  })

  it('keeps a signed-out row and hides a removed one', () => {
    expect(engineRowVisibility(true, 'out')).toBe('signed-out')
    expect(engineRowVisibility(true, 'hidden')).toBe('hidden')
    expect(engineRowVisibility(true, undefined)).toBe('signed-in')
    expect(engineRowVisibility(false, undefined)).toBe('signed-out')
  })
})
