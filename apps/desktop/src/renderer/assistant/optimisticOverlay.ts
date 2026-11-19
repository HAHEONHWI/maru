/** Index overlays for in-flight optimistic Gateway mutations (spec 0023). */

import type { Agent, AssistantIndex, Routine } from '../../shared/assistant'

export type OptimisticOverlay = {
  /** Agents removed from the roster until the Gateway confirms or we roll back. */
  removedAgentIds: string[]
  /** Create-bot placeholders (`pending:…`, or a server bot's own id) shown dimmed until the roster has it. */
  placeholders: Agent[]
  /** Routine enabled flips awaiting `cron.update`. */
  routineEnabled: Record<string, boolean>
  /** Keys for dimming: `agent:id`, `placeholder:id`, `routine:id`, `session:key`. */
  pendingKeys: string[]
}

export const emptyOptimistic: OptimisticOverlay = {
  removedAgentIds: [],
  placeholders: [],
  routineEnabled: {},
  pendingKeys: [],
}

export function pendingAgentKey(agentId: string): string {
  return `agent:${agentId}`
}

export function pendingPlaceholderKey(id: string): string {
  return `placeholder:${id}`
}

export function pendingRoutineKey(id: string): string {
  return `routine:${id}`
}

export function pendingSessionKey(sessionKey: string): string {
  return `session:${sessionKey}`
}

export function isPending(overlay: OptimisticOverlay, key: string): boolean {
  return overlay.pendingKeys.includes(key)
}

function withPending(keys: readonly string[], key: string, on: boolean): string[] {
  if (on) return keys.includes(key) ? [...keys] : [...keys, key]
  return keys.filter((candidate) => candidate !== key)
}

export function setPending(
  overlay: OptimisticOverlay,
  key: string,
  on: boolean,
): OptimisticOverlay {
  const pendingKeys = withPending(overlay.pendingKeys, key, on)
  return pendingKeys === overlay.pendingKeys ||
    (pendingKeys.length === overlay.pendingKeys.length &&
      pendingKeys.every((value, index) => value === overlay.pendingKeys[index]))
    ? overlay
    : { ...overlay, pendingKeys }
}

export function addRemovedAgent(overlay: OptimisticOverlay, agentId: string): OptimisticOverlay {
  const removedAgentIds = overlay.removedAgentIds.includes(agentId)
    ? overlay.removedAgentIds
    : [...overlay.removedAgentIds, agentId]
  return {
    ...overlay,
    removedAgentIds,
    pendingKeys: withPending(overlay.pendingKeys, pendingAgentKey(agentId), true),
  }
}

export function clearRemovedAgent(overlay: OptimisticOverlay, agentId: string): OptimisticOverlay {
  return {
    ...overlay,
    removedAgentIds: overlay.removedAgentIds.filter((id) => id !== agentId),
    pendingKeys: withPending(overlay.pendingKeys, pendingAgentKey(agentId), false),
  }
}

export function addPlaceholder(overlay: OptimisticOverlay, agent: Agent): OptimisticOverlay {
  const placeholders = [
    ...overlay.placeholders.filter((candidate) => candidate.id !== agent.id),
    agent,
  ]
  return {
    ...overlay,
    placeholders,
    pendingKeys: withPending(overlay.pendingKeys, pendingPlaceholderKey(agent.id), true),
  }
}

export function clearPlaceholder(
  overlay: OptimisticOverlay,
  placeholderId: string,
): OptimisticOverlay {
  return {
    ...overlay,
    placeholders: overlay.placeholders.filter((agent) => agent.id !== placeholderId),
    pendingKeys: withPending(overlay.pendingKeys, pendingPlaceholderKey(placeholderId), false),
  }
}

export function setRoutineOptimistic(
  overlay: OptimisticOverlay,
  routineId: string,
  enabled: boolean | null,
): OptimisticOverlay {
  const routineEnabled =
    enabled === null
      ? Object.fromEntries(
          Object.entries(overlay.routineEnabled).filter(([id]) => id !== routineId),
        )
      : { ...overlay.routineEnabled, [routineId]: enabled }
  return {
    ...overlay,
    routineEnabled,
    pendingKeys: withPending(overlay.pendingKeys, pendingRoutineKey(routineId), enabled !== null),
  }
}

/**
 * Drop overlays the server already reflects (dedupe), keep ones still in flight.
 * Call after every Gateway `index` push.
 */
export function reconcileOverlay(
  overlay: OptimisticOverlay,
  index: AssistantIndex,
): OptimisticOverlay {
  const serverIds = new Set(index.agents.map((agent) => agent.id))
  const removedAgentIds = overlay.removedAgentIds.filter((id) => serverIds.has(id))
  // A placeholder made with the server's own id is done once the roster lists that id.
  const placeholders = overlay.placeholders.filter((agent) => !serverIds.has(agent.id))
  const routinesById = new Map(index.routines.map((routine) => [routine.id, routine]))
  const routineEnabled: Record<string, boolean> = {}
  for (const [id, enabled] of Object.entries(overlay.routineEnabled)) {
    const server = routinesById.get(id)
    if (!server) continue
    if (server.enabled === enabled) continue
    routineEnabled[id] = enabled
  }
  let pendingKeys = overlay.pendingKeys.filter((key) => {
    if (key.startsWith('agent:')) {
      const id = key.slice('agent:'.length)
      return removedAgentIds.includes(id)
    }
    if (key.startsWith('routine:')) {
      const id = key.slice('routine:'.length)
      return id in routineEnabled
    }
    if (key.startsWith('placeholder:')) {
      const id = key.slice('placeholder:'.length)
      return placeholders.some((agent) => agent.id === id)
    }
    return true
  })
  for (const id of removedAgentIds) {
    pendingKeys = withPending(pendingKeys, pendingAgentKey(id), true)
  }
  for (const id of Object.keys(routineEnabled)) {
    pendingKeys = withPending(pendingKeys, pendingRoutineKey(id), true)
  }
  return {
    ...overlay,
    removedAgentIds,
    placeholders,
    routineEnabled,
    pendingKeys,
  }
}

/** Project Gateway index through in-flight overlays for UI reads. */
export function projectIndex(index: AssistantIndex, overlay: OptimisticOverlay): AssistantIndex {
  const removed = new Set(overlay.removedAgentIds)
  const agents = [
    ...index.agents.filter((agent) => !removed.has(agent.id)),
    ...overlay.placeholders.filter((agent) => !index.agents.some((row) => row.id === agent.id)),
  ]
  const sessions = index.sessions.filter((session) => !removed.has(session.agentId))
  const routines: Routine[] = index.routines.map((routine) => {
    const enabled = overlay.routineEnabled[routine.id]
    return enabled === undefined ? routine : { ...routine, enabled }
  })
  return { ...index, agents, sessions, routines }
}

export function makePlaceholderAgent(id: string, name: string, title: string | null): Agent {
  return {
    id,
    name,
    emoji: null,
    title,
    isDefault: false,
    status: 'idle',
    unread: 0,
    activity: null,
  }
}
