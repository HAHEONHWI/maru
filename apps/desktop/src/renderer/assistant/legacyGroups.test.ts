// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BotGroup } from '../../shared/groups'
import { LEGACY_GROUPS_KEY, migrateLegacyGroups, readLegacyGroups } from './legacyGroups'
import type { AssistantStore } from './store'

const desk: BotGroup = {
  id: 'desk',
  name: 'Desk',
  coordinatorId: 'chief',
  memberIds: ['chief', 'research'],
  sessionKey: 'agent:chief:group-desk',
  createdAt: 1,
  updatedAt: 1,
}

function storeWith(
  teams: { id: string }[],
  createTeam: (input: { id: string }) => Promise<{ ok: boolean; error?: string }>,
) {
  return {
    getState: () => ({ index: { serverTeams: teams } }),
    createTeam,
  } as unknown as AssistantStore
}

afterEach(() => window.localStorage.clear())

describe('legacy browser teams', () => {
  it('reads valid stored teams and ignores bad JSON', () => {
    window.localStorage.setItem(LEGACY_GROUPS_KEY, JSON.stringify([desk, { id: 1 }]))
    expect(readLegacyGroups()).toEqual([desk])
    window.localStorage.setItem(LEGACY_GROUPS_KEY, '{not-json')
    expect(readLegacyGroups()).toEqual([])
  })

  it('sends each stored team to the server once, then drops the key', async () => {
    window.localStorage.setItem(LEGACY_GROUPS_KEY, JSON.stringify([desk]))
    const createTeam = vi.fn(async () => ({ ok: true }))
    await migrateLegacyGroups(storeWith([], createTeam))
    expect(createTeam).toHaveBeenCalledWith({
      id: 'desk',
      name: 'Desk',
      coordinatorId: 'chief',
      memberIds: ['chief', 'research'],
    })
    expect(window.localStorage.getItem(LEGACY_GROUPS_KEY)).toBeNull()
  })

  it('skips a team the server already has and still drops the key', async () => {
    window.localStorage.setItem(LEGACY_GROUPS_KEY, JSON.stringify([desk]))
    const createTeam = vi.fn(async () => ({ ok: true }))
    await migrateLegacyGroups(storeWith([{ id: 'desk' }], createTeam))
    expect(createTeam).not.toHaveBeenCalled()
    expect(window.localStorage.getItem(LEGACY_GROUPS_KEY)).toBeNull()
  })

  it('keeps the key when the server refuses a team so the next start retries', async () => {
    window.localStorage.setItem(LEGACY_GROUPS_KEY, JSON.stringify([desk]))
    await migrateLegacyGroups(storeWith([], async () => ({ ok: false, error: 'offline' })))
    expect(window.localStorage.getItem(LEGACY_GROUPS_KEY)).not.toBeNull()
  })

  it('drops an empty or unreadable key', async () => {
    window.localStorage.setItem(LEGACY_GROUPS_KEY, '{not-json')
    await migrateLegacyGroups(storeWith([], async () => ({ ok: true })))
    expect(window.localStorage.getItem(LEGACY_GROUPS_KEY)).toBeNull()
  })
})
