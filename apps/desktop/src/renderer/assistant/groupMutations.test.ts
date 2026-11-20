// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GroupStore } from './groupMutations'
import { deleteGroupOptimistic, updateGroupOptimistic } from './groupMutations'
import { BOT_GROUPS_KEY, createBotGroup, loadBotGroups, resetBotGroupsCache } from './groups'

function fakeStore(overrides: Partial<GroupStore> = {}): GroupStore {
  return {
    getState: vi.fn(() => ({ view: null }) as unknown as ReturnType<GroupStore['getState']>),
    dispatch: vi.fn(),
    ...overrides,
  }
}

afterEach(() => {
  window.localStorage.removeItem(BOT_GROUPS_KEY)
  resetBotGroupsCache()
})

describe('group mutations', () => {
  it('edits and deletes a group kept only on this device', async () => {
    const group = createBotGroup({ name: 'Desk', coordinatorId: 'chief', memberIds: ['research'] })
    if (!group) throw new Error('fixture')
    const store = fakeStore()

    expect(
      await updateGroupOptimistic(store, group.id, {
        name: 'Front desk',
        memberIds: ['chief', 'research', 'writing'],
      }),
    ).toBe(true)
    expect(loadBotGroups()[0]).toMatchObject({
      name: 'Front desk',
      memberIds: ['chief', 'research', 'writing'],
    })

    const removed = vi.fn()
    expect(await deleteGroupOptimistic(store, group, removed)).toBe(true)
    expect(removed).toHaveBeenCalled()
    expect(loadBotGroups()).toEqual([])
  })
})
