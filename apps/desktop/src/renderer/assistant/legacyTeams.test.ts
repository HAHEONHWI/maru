// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BotTeam } from '../../shared/teamModel'
import { LEGACY_TEAMS_KEY, migrateLegacyTeams, readLegacyTeams } from './legacyTeams'
import type { AssistantStore } from './store'

const desk: BotTeam = {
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
    window.localStorage.setItem(LEGACY_TEAMS_KEY, JSON.stringify([desk, { id: 1 }]))
    expect(readLegacyTeams()).toEqual([desk])
    window.localStorage.setItem(LEGACY_TEAMS_KEY, '{not-json')
    expect(readLegacyTeams()).toEqual([])
  })

  it('sends each stored team to the server once, then drops the key', async () => {
    window.localStorage.setItem(LEGACY_TEAMS_KEY, JSON.stringify([desk]))
    const createTeam = vi.fn(async () => ({ ok: true }))
    await migrateLegacyTeams(storeWith([], createTeam))
    expect(createTeam).toHaveBeenCalledWith({
      id: 'desk',
      name: 'Desk',
      coordinatorId: 'chief',
      memberIds: ['chief', 'research'],
    })
    expect(window.localStorage.getItem(LEGACY_TEAMS_KEY)).toBeNull()
  })

  it('skips a team the server already has and still drops the key', async () => {
    window.localStorage.setItem(LEGACY_TEAMS_KEY, JSON.stringify([desk]))
    const createTeam = vi.fn(async () => ({ ok: true }))
    await migrateLegacyTeams(storeWith([{ id: 'desk' }], createTeam))
    expect(createTeam).not.toHaveBeenCalled()
    expect(window.localStorage.getItem(LEGACY_TEAMS_KEY)).toBeNull()
  })

  it('keeps the key when the server refuses a team so the next start retries', async () => {
    window.localStorage.setItem(LEGACY_TEAMS_KEY, JSON.stringify([desk]))
    await migrateLegacyTeams(storeWith([], async () => ({ ok: false, error: 'offline' })))
    expect(window.localStorage.getItem(LEGACY_TEAMS_KEY)).not.toBeNull()
  })

  it('drops an empty or unreadable key', async () => {
    window.localStorage.setItem(LEGACY_TEAMS_KEY, '{not-json')
    await migrateLegacyTeams(storeWith([], async () => ({ ok: true })))
    expect(window.localStorage.getItem(LEGACY_TEAMS_KEY)).toBeNull()
  })
})
