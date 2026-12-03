// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { SERVER_TEAM, type ServerTeam } from '../../shared/teams'
import { seedGroup } from './teamFixture.test-util'
import { followServerTeams, loadBotTeams, resetBotTeamsCache } from './teams'

afterEach(() => {
  window.localStorage.clear()
  resetBotTeamsCache()
})

const team: ServerTeam = {
  id: 'desk',
  name: 'Desk',
  coordinatorId: 'chief',
  memberIds: ['chief', 'research'],
  sessionKey: 'agent:chief:group-desk',
  createdAt: 1,
  updatedAt: 1,
  backend: SERVER_TEAM,
}

describe('bot groups', () => {
  it('lists only the teams the server reports', () => {
    expect(loadBotTeams()).toEqual([])
    followServerTeams([team])
    expect(loadBotTeams()).toEqual([team])
    followServerTeams([])
    expect(loadBotTeams()).toEqual([])
  })

  it('never reads teams from the browser', () => {
    window.localStorage.setItem('maru.bot-groups', JSON.stringify([team]))
    resetBotTeamsCache()
    expect(loadBotTeams()).toEqual([])
  })

  it('shows a seeded fixture group below the server team with the same session key only once', () => {
    seedGroup({ name: 'Desk', coordinatorId: 'chief', memberIds: ['research'] })
    followServerTeams([team])
    expect(loadBotTeams()).toEqual([team])
  })
})
