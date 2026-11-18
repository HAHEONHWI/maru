// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GroupStore } from './groupMutations'
import {
  createGroupOptimistic,
  deleteGroupOptimistic,
  updateGroupOptimistic,
} from './groupMutations'
import {
  BOT_GROUPS_KEY,
  createBotGroup,
  loadBotGroups,
  loadPendingBotGroups,
  resetBotGroupsCache,
} from './groups'
import { listToasts, resetToasts } from './toasts'

function fakeStore(overrides: Partial<GroupStore> = {}): GroupStore {
  return {
    getState: vi.fn(() => ({ view: null }) as unknown as ReturnType<GroupStore['getState']>),
    dispatch: vi.fn(),
    createGroupSession: vi.fn(async (input) => ({
      ok: true as const,
      sessionKey: input.sessionKey,
    })),
    setSessionLabel: vi.fn(async () => ({ ok: true as const })),
    deleteGroupSession: vi.fn(async () => ({ ok: true as const })),
    ...overrides,
  }
}

afterEach(() => {
  window.localStorage.removeItem(BOT_GROUPS_KEY)
  resetBotGroupsCache()
  resetToasts()
})

describe('group mutations', () => {
  it('create marks the group pending until the Gateway session exists', async () => {
    const store = fakeStore()
    const done = createGroupOptimistic(store, {
      name: 'Desk',
      coordinatorId: 'chief',
      memberIds: ['chief', 'research'],
    })
    expect(loadPendingBotGroups().has('desk')).toBe(true)
    expect(store.dispatch).toHaveBeenCalledWith({
      type: 'select-group',
      groupId: 'desk',
      coordinatorId: 'chief',
      sessionKey: 'agent:chief:group-desk',
    })
    await expect(done).resolves.toBe(true)
    expect(loadPendingBotGroups().size).toBe(0)
    expect(loadBotGroups()).toHaveLength(1)
  })

  it('rename failure restores the old name; Retry applies it again', async () => {
    const group = createBotGroup({ name: 'Desk', coordinatorId: 'chief', memberIds: ['research'] })
    if (!group) throw new Error('fixture')
    const setSessionLabel = vi
      .fn<GroupStore['setSessionLabel']>()
      .mockResolvedValueOnce({ ok: false, error: 'label already in use' })
      .mockResolvedValue({ ok: true })
    const store = fakeStore({ setSessionLabel })
    await expect(
      updateGroupOptimistic(store, group.id, { name: 'Front', memberIds: group.memberIds }),
    ).resolves.toBe(false)
    expect(loadBotGroups()[0]?.name).toBe('Desk')
    expect(loadPendingBotGroups().size).toBe(0)
    expect(listToasts()[0]?.message).toBe("Couldn't rename Desk: label already in use")

    listToasts()[0]?.action?.run()
    expect(loadBotGroups()[0]?.name).toBe('Front')
    await vi.waitFor(() => expect(setSessionLabel).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(loadPendingBotGroups().size).toBe(0))
    expect(loadBotGroups()[0]?.name).toBe('Front')
  })

  it('member-only edits stay local and skip the Gateway', async () => {
    const group = createBotGroup({ name: 'Desk', coordinatorId: 'chief', memberIds: ['research'] })
    if (!group) throw new Error('fixture')
    const store = fakeStore()
    await updateGroupOptimistic(store, group.id, {
      name: 'Desk',
      memberIds: ['chief', 'research', 'writing'],
    })
    expect(store.setSessionLabel).not.toHaveBeenCalled()
    expect(loadBotGroups()[0]?.memberIds).toEqual(['chief', 'research', 'writing'])
  })

  it('delete failure puts the group back; Retry removes it again', async () => {
    const group = createBotGroup({ name: 'Desk', coordinatorId: 'chief', memberIds: ['research'] })
    if (!group) throw new Error('fixture')
    const deleteGroupSession = vi
      .fn<GroupStore['deleteGroupSession']>()
      .mockResolvedValueOnce({ ok: false, error: 'offline' })
      .mockResolvedValue({ ok: true })
    const onRemoved = vi.fn()
    const store = fakeStore({ deleteGroupSession })
    const done = deleteGroupOptimistic(store, group, onRemoved)
    expect(loadBotGroups()).toEqual([])
    expect(onRemoved).toHaveBeenCalledTimes(1)
    await expect(done).resolves.toBe(false)
    expect(loadBotGroups()).toEqual([group])

    listToasts()[0]?.action?.run()
    expect(loadBotGroups()).toEqual([])
    await vi.waitFor(() => expect(deleteGroupSession).toHaveBeenCalledTimes(2))
    expect(loadBotGroups()).toEqual([])
  })
})
