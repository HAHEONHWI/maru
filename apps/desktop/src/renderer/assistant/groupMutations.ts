/**
 * Optimistic bot group create / rename / delete (spec 0023).
 *
 * Every local write happens inside `apply()`, so the failure toast's Retry redoes the
 * whole mutation (local row + Gateway call), not just the Gateway half.
 */

import {
  MAX_GROUP_MEMBERS,
  MIN_GROUP_MEMBERS,
  normalizeGroupMembers,
  type BotGroup,
} from '../../shared/groups'
import { isServerTeam, teamSessionKey } from '../../shared/teams'
import {
  createBotGroup,
  deleteBotGroup,
  getBotGroup,
  restoreBotGroup,
  setBotGroupPending,
  updateBotGroup,
  type CreateBotGroupInput,
} from './groups'
import { runOptimisticMutation } from './optimisticMutation'
import type { AssistantStore } from './store'

export type GroupStore = Pick<
  AssistantStore,
  'getState' | 'dispatch' | 'createGroupSession' | 'setSessionLabel' | 'deleteGroupSession'
> &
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

function viewingGroup(store: GroupStore, groupId: string): boolean {
  const view = store.getState().view
  return view?.kind === 'group' && view.groupId === groupId
}

/**
 * Writes the group locally (dimmed, selected), then creates its Gateway session.
 * Failure removes the row, moves the view back to the coordinator, and toasts with Retry.
 */
export function createGroupOptimistic(
  store: GroupStore,
  draft: CreateBotGroupInput,
): Promise<boolean> {
  let group: BotGroup | null = null
  return runOptimisticMutation<BotGroup | null>({
    failureLabel: `Couldn't create team ${draft.name.trim()}`,
    apply() {
      group = createBotGroup(draft)
      if (group) {
        setBotGroupPending(group.id, true)
        store.dispatch({
          type: 'select-group',
          groupId: group.id,
          coordinatorId: group.coordinatorId,
          sessionKey: group.sessionKey,
        })
      }
      return group
    },
    rollback(created) {
      if (!created) return
      const wasViewing = viewingGroup(store, created.id)
      deleteBotGroup(created.id)
      if (wasViewing) store.dispatch({ type: 'select-agent', agentId: created.coordinatorId })
    },
    async commit() {
      const created = group
      if (!created) return { ok: false, error: GROUP_MEMBERS_HINT }
      const result = await store.createGroupSession({
        sessionKey: created.sessionKey,
        agentId: created.coordinatorId,
        label: created.name,
      })
      if (!result.ok) return result
      setBotGroupPending(created.id, false)
      return { ok: true }
    },
  })
}

/**
 * Saves name + members locally. Members are Maru-only; a name change also renames the
 * Gateway session label, and a failed rename restores the previous name.
 */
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
  if (!before || before.name === name) {
    return Promise.resolve(updateBotGroup(groupId, patch) !== null)
  }
  return runOptimisticMutation<BotGroup | null>({
    failureLabel: `Couldn't rename ${before.name}`,
    apply() {
      const previous = getBotGroup(groupId) ?? null
      if (updateBotGroup(groupId, patch)) setBotGroupPending(groupId, true)
      return previous
    },
    rollback(previous) {
      setBotGroupPending(groupId, false)
      if (previous) updateBotGroup(groupId, { name: previous.name })
    },
    async commit() {
      const result = await store.setSessionLabel(before.sessionKey, name)
      if (!result.ok) return result
      setBotGroupPending(groupId, false)
      return { ok: true }
    },
  })
}

/**
 * Removes the group locally (`onRemoved` moves the view away), then deletes the Gateway
 * session. Failure puts the group back and toasts with Retry.
 */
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
  return runOptimisticMutation<BotGroup>({
    failureLabel: `Couldn't delete ${group.name}`,
    apply() {
      const snapshot = getBotGroup(group.id) ?? group
      deleteBotGroup(group.id)
      onRemoved?.()
      return snapshot
    },
    rollback(snapshot) {
      restoreBotGroup(snapshot)
    },
    commit: () => store.deleteGroupSession(group.sessionKey),
  })
}
