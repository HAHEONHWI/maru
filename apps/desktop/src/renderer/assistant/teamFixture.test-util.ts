import {
  buildTeamSessionKey,
  normalizeTeamMembers,
  slugifyTeamName,
  type BotTeam,
} from '../../shared/teamModel'
import { loadBotTeams, seedBotTeams } from './teams'

export function seedGroup(input: {
  name: string
  coordinatorId: string
  memberIds: readonly string[]
}): BotTeam | null {
  const memberIds = normalizeTeamMembers(input.coordinatorId, input.memberIds)
  if (!memberIds) return null
  const id = slugifyTeamName(input.name)
  const group: BotTeam = {
    id,
    name: input.name,
    coordinatorId: input.coordinatorId,
    memberIds,
    sessionKey: buildTeamSessionKey(input.coordinatorId, id),
    createdAt: 1_000,
    updatedAt: 1_000,
  }
  seedBotTeams([...loadBotTeams(), group])
  return group
}
