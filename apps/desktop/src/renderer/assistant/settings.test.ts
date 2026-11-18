// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

beforeEach(() => {
  window.localStorage.clear()
  vi.resetModules()
})

describe('appearance settings', () => {
  it('drops the retired show-test-sessions key when settings load', async () => {
    window.localStorage.setItem('maru.show-test-sessions', '1')
    const { appearanceStore } = await import('./settings')

    expect(appearanceStore.get().theme).toBe('system')
    expect(window.localStorage.getItem('maru.show-test-sessions')).toBeNull()
  })
})
