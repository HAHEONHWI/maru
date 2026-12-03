import { resolveBotAppearance, type BotAppearanceMap } from '../../shared/bot-appearance'
import { botDisplayName, readableBotName } from '../../shared/botDisplayName'
import type { TeamMemberName } from '../../shared/teamRouting'

export function directMentionMembers(
  agents: readonly { id: string; name: string }[],
  selfId: string,
  appearance: BotAppearanceMap,
): TeamMemberName[] {
  return agents
    .filter((agent) => agent.id !== selfId)
    .map((agent) => ({
      id: agent.id,
      name: agent.name,
      displayName: botDisplayName(
        resolveBotAppearance(agent.id, readableBotName(agent.name) ?? '', appearance[agent.id])
          .displayName,
        agent.name,
      ),
    }))
}
