import { describe, expect, it } from 'vitest'
import { serverLocationLabel } from './format'

describe('serverLocationLabel', () => {
  const choices = [
    { id: 'p', name: 'home-server', kind: 'primary' as const, self: false },
    { id: 's', name: 'Build box', kind: 'ssh' as const, self: false },
    { id: 'j', name: 'Studio', kind: 'joined' as const, self: true },
  ]

  it('names a server device location, Automatic for none, and a removed one', () => {
    expect(serverLocationLabel(choices, null, 'linux')).toBe('Automatic')
    expect(serverLocationLabel(choices, 's', 'linux')).toBe('Build box')
    expect(serverLocationLabel(choices, 'gone', 'linux')).toBe('Removed device')
  })

  it("names this app's machine This Mac on macOS", () => {
    expect(serverLocationLabel(choices, 'j', 'darwin')).toBe('This Mac')
  })
})
