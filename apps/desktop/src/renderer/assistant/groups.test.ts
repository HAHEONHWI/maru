// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import {
  BOT_GROUPS_KEY,
  createBotGroup,
  deleteBotGroup,
  loadBotGroups,
  resetBotGroupsCache,
  saveBotGroups,
  updateBotGroup,
} from './groups'

afterEach(() => {
  window.localStorage.removeItem(BOT_GROUPS_KEY)
  resetBotGroupsCache()
})

describe('bot groups local storage', () => {
  it('creates a group with coordinator first and a Gateway session key', () => {
    const group = createBotGroup({
      name: 'Desk',
      coordinatorId: 'chief',
      memberIds: ['research', 'trends'],
      now: 1_000,
    })
    expect(group).toMatchObject({
      id: 'desk',
      name: 'Desk',
      coordinatorId: 'chief',
      memberIds: ['chief', 'research', 'trends'],
      sessionKey: 'agent:chief:group-desk',
    })
    expect(loadBotGroups()).toHaveLength(1)
  })

  it('rejects under/over member counts', () => {
    expect(
      createBotGroup({ name: 'Solo', coordinatorId: 'chief', memberIds: ['chief'] }),
    ).toBeNull()
  })

  it('updates name and members, and deletes', () => {
    const group = createBotGroup({
      name: 'Desk',
      coordinatorId: 'chief',
      memberIds: ['research'],
    })
    expect(group).not.toBeNull()
    if (!group) return
    const updated = updateBotGroup(group.id, {
      name: 'Desk 2',
      memberIds: ['chief', 'research', 'trends'],
    })
    expect(updated?.name).toBe('Desk 2')
    expect(updated?.memberIds).toEqual(['chief', 'research', 'trends'])
    deleteBotGroup(group.id)
    expect(loadBotGroups()).toEqual([])
  })

  it('recovers from bad JSON', () => {
    window.localStorage.setItem(BOT_GROUPS_KEY, '{not-json')
    resetBotGroupsCache()
    expect(loadBotGroups()).toEqual([])
    saveBotGroups([])
  })
})
