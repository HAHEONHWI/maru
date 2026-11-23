import { describe, expect, it } from 'vitest'
import { serverLocationLabel } from './format'

describe('serverLocationLabel', () => {
  const locations = [
    { id: 'device:p', device: 'p', kind: 'primary' as const, label: 'home-server' },
    { id: 'device:s', device: 's', kind: 'ssh' as const, label: 'Build box' },
  ]

  it('names a server device location, Automatic for none, and a removed one', () => {
    expect(serverLocationLabel(locations, null)).toBe('Automatic')
    expect(serverLocationLabel(locations, 's')).toBe('Build box')
    expect(serverLocationLabel(locations, 'gone')).toBe('Removed device')
  })
})
