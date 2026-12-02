// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TeamStore } from './teamMutations'
import { deleteTeamOptimistic, updateTeamOptimistic } from './teamMutations'
import { resetBotTeamsCache } from './teams'

function fakeStore(overrides: Partial<TeamStore> = {}): TeamStore {
  return {
    getState: vi.fn(() => ({ view: null }) as unknown as ReturnType<TeamStore['getState']>),
    dispatch: vi.fn(),
    ...overrides,
  }
}

afterEach(() => {
  resetBotTeamsCache()
})

describe('group mutations', () => {
  it('does nothing for a group the server does not hold', async () => {
    const store = fakeStore()
    const group = {
      id: 'desk',
      name: 'Desk',
      coordinatorId: 'chief',
      memberIds: ['chief', 'research'],
      sessionKey: 'agent:chief:group-desk',
      createdAt: 1,
      updatedAt: 1,
    }
    expect(
      await updateTeamOptimistic(store, group.id, {
        name: 'Front desk',
        memberIds: ['chief', 'research'],
      }),
    ).toBe(false)
    const removed = vi.fn()
    expect(await deleteTeamOptimistic(store, group, removed)).toBe(false)
    expect(removed).not.toHaveBeenCalled()
  })
})
