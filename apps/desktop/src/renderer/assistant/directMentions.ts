import { resolveAgentAppearance, type AgentAppearanceMap } from '../../shared/agent-appearance'
import { botDisplayName, readableBotName } from '../../shared/botDisplayName'
import type { GroupMemberName } from '../../shared/groupRouting'

/** Bots the mention picker offers in a direct chat: every bot except the one in this chat. */
export function directMentionMembers(
  agents: readonly { id: string; name: string }[],
  selfId: string,
  appearance: AgentAppearanceMap,
): GroupMemberName[] {
  return agents
    .filter((agent) => agent.id !== selfId)
    .map((agent) => ({
      id: agent.id,
      name: agent.name,
      displayName: botDisplayName(
        resolveAgentAppearance(agent.id, readableBotName(agent.name) ?? '', appearance[agent.id])
          .displayName,
        agent.name,
      ),
    }))
}
