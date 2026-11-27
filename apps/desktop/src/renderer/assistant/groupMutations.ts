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
import { t } from '../i18n'

export type GroupStore = Pick<AssistantStore, 'getState' | 'dispatch'> &
  Partial<Pick<AssistantStore, 'createTeam' | 'updateTeam' | 'deleteTeam'>>

function noTeams() {
  return { ok: false as const, error: t('sidebar.team.needsDesktop') }
}

export function createTeamOptimistic(
  store: GroupStore,
  draft: CreateBotGroupInput,
  id: string = crypto.randomUUID(),
): Promise<boolean> {
  const name = draft.name.trim()
  const memberIds = normalizeGroupMembers(draft.coordinatorId, draft.memberIds)
  return runOptimisticMutation<null>({
    failureLabel: t('sidebar.team.createFailed', { name }),
    apply: () => null,
    rollback: () => undefined,
    async commit() {
      if (!memberIds || !name) return { ok: false, error: groupMembersHint() }
      const result =
        (await store.createTeam?.({ id, name, coordinatorId: draft.coordinatorId, memberIds })) ??
        noTeams()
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

export function groupMembersHint(): string {
  return t('sidebar.team.membersHint', { min: MIN_GROUP_MEMBERS, max: MAX_GROUP_MEMBERS })
}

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
      failureLabel: t('sidebar.team.saveFailed', { name: before.name }),
      apply: () => null,
      rollback: () => undefined,
      async commit() {
        if (!memberIds || !name) return { ok: false, error: groupMembersHint() }
        return (
          (await store.updateTeam?.({
            id: before.id,
            name,
            coordinatorId: before.coordinatorId,
            memberIds,
          })) ?? noTeams()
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
      failureLabel: t('sidebar.team.deleteFailed', { name: group.name }),
      apply() {
        onRemoved?.()
        return null
      },
      rollback: () => undefined,
      commit: async () => (await store.deleteTeam?.(group.id)) ?? noTeams(),
    })
  }
  deleteBotGroup(group.id)
  onRemoved?.()
  return Promise.resolve(true)
}
