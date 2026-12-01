import {
  groupSessionKey,
  normalizeGroupMembers,
  slugifyGroupName,
  type BotGroup,
} from '../../shared/groups'
import { loadBotGroups, seedBotGroups } from './groups'

export function seedGroup(input: {
  name: string
  coordinatorId: string
  memberIds: readonly string[]
}): BotGroup | null {
  const memberIds = normalizeGroupMembers(input.coordinatorId, input.memberIds)
  if (!memberIds) return null
  const id = slugifyGroupName(input.name)
  const group: BotGroup = {
    id,
    name: input.name,
    coordinatorId: input.coordinatorId,
    memberIds,
    sessionKey: groupSessionKey(input.coordinatorId, id),
    createdAt: 1_000,
    updatedAt: 1_000,
  }
  seedBotGroups([...loadBotGroups(), group])
  return group
}
