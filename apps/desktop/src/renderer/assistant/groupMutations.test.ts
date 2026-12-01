// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GroupStore } from './groupMutations'
import { deleteGroupOptimistic, updateGroupOptimistic } from './groupMutations'
import { resetBotGroupsCache } from './groups'

function fakeStore(overrides: Partial<GroupStore> = {}): GroupStore {
  return {
    getState: vi.fn(() => ({ view: null }) as unknown as ReturnType<GroupStore['getState']>),
    dispatch: vi.fn(),
    ...overrides,
  }
}

afterEach(() => {
  resetBotGroupsCache()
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
      await updateGroupOptimistic(store, group.id, {
        name: 'Front desk',
        memberIds: ['chief', 'research'],
      }),
    ).toBe(false)
    const removed = vi.fn()
    expect(await deleteGroupOptimistic(store, group, removed)).toBe(false)
    expect(removed).not.toHaveBeenCalled()
  })
})
