import type { Agent } from '../../shared/assistant'
import type { BotGroup } from '../../shared/groups'

export type GroupMemberLine = {
  id: string
  name: string
  title: string | null
  coordinator: boolean
}

/**
 * Builds the instruction block Maru prepends when the user posts in a group.
 * The coordinator session receives this so it can split work with sessions_send.
 */
export function buildGroupPreamble(
  group: Pick<BotGroup, 'name' | 'coordinatorId' | 'memberIds'>,
  agents: readonly Agent[],
  displayName: (agentId: string, fallback: string) => string = (_id, fallback) => fallback,
): string {
  const lines = group.memberIds.map((id) => {
    const agent = agents.find((candidate) => candidate.id === id)
    const name = displayName(id, agent?.name ?? id)
    const title = agent?.title?.trim() || null
    const role = id === group.coordinatorId ? 'coordinator' : 'member'
    const titlePart = title ? `, ${title}` : ''
    return `- ${id} (${name}${titlePart}) [${role}]`
  })
  return [
    `[Maru group: ${group.name}]`,
    'You are the coordinator for this group chat. Split work across members with sessions_send when useful; keep replies attributed so the group thread stays readable.',
    'Members (coordinator first):',
    ...lines,
    'User message:',
  ].join('\n')
}

/** Wraps a user message for chat.send into a group coordinator session. */
export function withGroupPreamble(
  group: Pick<BotGroup, 'name' | 'coordinatorId' | 'memberIds'>,
  agents: readonly Agent[],
  userText: string,
  displayName?: (agentId: string, fallback: string) => string,
): string {
  return `${buildGroupPreamble(group, agents, displayName)}\n${userText}`
}

/** Strips the OpenClaw inter-session header so the group thread can show the body. */
export function stripInterSessionHeader(text: string): string {
  const trimmed = text.trim()
  if (!trimmed.startsWith('[Inter-session message]')) return trimmed
  const lines = trimmed.split('\n')
  // Drop the marker line and the standard caution paragraph when present.
  let start = 1
  if (lines[1]?.includes('This content was routed by OpenClaw')) {
    start = 2
    while (start < lines.length && lines[start]?.trim() === '') start += 1
  }
  return lines.slice(start).join('\n').trim() || trimmed
}

/** Parses a sessions_send tool input for the target bot / session. */
export function targetFromSessionsSendInput(input: string | null | undefined): string | null {
  if (!input) return null
  try {
    const parsed: unknown = JSON.parse(input)
    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>
      if (typeof record.agentId === 'string' && record.agentId.trim()) return record.agentId.trim()
      if (typeof record.sessionKey === 'string') {
        const match = /^agent:([^:]+):/.exec(record.sessionKey)
        if (match?.[1]) return match[1]
      }
      if (typeof record.label === 'string' && record.label.trim()) return record.label.trim()
    }
  } catch {
    // Fall through to regex heuristics for non-JSON tool dumps.
  }
  const agent = /\bagentId["'\s:=]+([A-Za-z0-9_-]+)/.exec(input)
  if (agent?.[1]) return agent[1]
  const session = /\bsessionKey["'\s:=]+agent:([^:\s"']+)/.exec(input)
  if (session?.[1]) return session[1]
  return null
}
