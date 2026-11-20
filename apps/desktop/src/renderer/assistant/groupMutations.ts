import {
  MAX_GROUP_MEMBERS,
  MIN_GROUP_MEMBERS,
  normalizeGroupMembers,
  type BotGroup,
} from '../../shared/groups'
import { isServerTeam, teamSessionKey } from '../../shared/teams'
import { deleteBotGroup, getBotGroup, updateBotGroup, type CreateBotGroupInput } from './groups'
import { runOptimisticMutation } from './optimisticMutation'
import type { AssistantStore } from './store'

export type GroupStore = Pick<AssistantStore, 'getState' | 'dispatch'> &
  Partial<Pick<AssistantStore, 'createTeam' | 'updateTeam' | 'deleteTeam'>>

const NO_TEAMS = { ok: false as const, error: 'Maru Server teams need the desktop app.' }

export function createTeamOptimistic(
  store: GroupStore,
  draft: CreateBotGroupInput,
  id: string = crypto.randomUUID(),
): Promise<boolean> {
  const name = draft.name.trim()
  const memberIds = normalizeGroupMembers(draft.coordinatorId, draft.memberIds)
  return runOptimisticMutation<null>({
    failureLabel: `Couldn't create team ${name}`,
    apply: () => null,
    rollback: () => undefined,
    async commit() {
      if (!memberIds || !name) return { ok: false, error: GROUP_MEMBERS_HINT }
      const result =
        (await store.createTeam?.({ id, name, coordinatorId: draft.coordinatorId, memberIds })) ??
        NO_TEAMS
      if (!result.ok) return result
      store.dispatch({
        type: 'select-group',
        groupId: id,
        coordinatorId: draft.coordinatorId,
        sessionKey: teamSessionKey(draft.coordinatorId, id),
      })
      return { ok: true }
    },
  })
}

export const GROUP_MEMBERS_HINT = `Pick ${String(MIN_GROUP_MEMBERS)}–${String(MAX_GROUP_MEMBERS)} bots including the coordinator.`

export function updateGroupOptimistic(
  store: GroupStore,
  groupId: string,
  patch: { name: string; memberIds: readonly string[] },
): Promise<boolean> {
  const before = getBotGroup(groupId)
  const name = patch.name.trim()
  if (before && isServerTeam(before)) {
    const memberIds = normalizeGroupMembers(before.coordinatorId, patch.memberIds)
    return runOptimisticMutation<null>({
      failureLabel: `Couldn't save ${before.name}`,
      apply: () => null,
      rollback: () => undefined,
      async commit() {
        if (!memberIds || !name) return { ok: false, error: GROUP_MEMBERS_HINT }
        return (
          (await store.updateTeam?.({
            id: before.id,
            name,
            coordinatorId: before.coordinatorId,
            memberIds,
          })) ?? NO_TEAMS
        )
      },
    })
  }
  return Promise.resolve(updateBotGroup(groupId, patch) !== null)
}

export function deleteGroupOptimistic(
  store: GroupStore,
  group: BotGroup,
  onRemoved?: () => void,
): Promise<boolean> {
  if (isServerTeam(group)) {
    return runOptimisticMutation<null>({
      failureLabel: `Couldn't delete ${group.name}`,
      apply() {
        onRemoved?.()
        return null
      },
      rollback: () => undefined,
      commit: async () => (await store.deleteTeam?.(group.id)) ?? NO_TEAMS,
    })
  }
  deleteBotGroup(group.id)
  onRemoved?.()
  return Promise.resolve(true)
}
