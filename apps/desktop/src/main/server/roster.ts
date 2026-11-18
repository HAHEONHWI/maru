import type { Agent, AssistantIndex } from '../../shared/assistant'
import type { ServerRoster } from './client'

export function serverAgents({ bots, conversations }: ServerRoster): Agent[] {
  const unread = new Map<string, number>()
  for (const conversation of conversations) {
    unread.set(conversation.bot, (unread.get(conversation.bot) ?? 0) + conversation.unread)
  }
  return bots.map((bot) => ({
    id: bot.id,
    name: bot.name,
    emoji: bot.appearance.emoji ?? null,
    title: bot.appearance.role ?? null,
    isDefault: false,
    status: 'idle',
    unread: unread.get(bot.id) ?? 0,
    activity: null,
    backend: 'maru-server',
  }))
}

export type MergedRoster = {
  index: AssistantIndex
  /** Server bots left out because a Gateway bot has the same id. */
  shadowed: string[]
}

/**
 * The roster lists Gateway bots, then server bots. A bot belongs to exactly one
 * backend: when ids collide the Gateway bot stays, so an existing bot keeps
 * working unchanged until it is moved in phase 4 of spec 0027.
 */
export function mergeRoster(index: AssistantIndex, roster: ServerRoster): MergedRoster {
  if (roster.bots.length === 0) return { index, shadowed: [] }
  const gateway = new Set(index.agents.map((agent) => agent.id))
  const shadowed: string[] = []
  const server: Agent[] = []
  for (const agent of serverAgents(roster)) {
    if (gateway.has(agent.id)) shadowed.push(agent.id)
    else server.push(agent)
  }
  return { index: { ...index, agents: [...index.agents, ...server] }, shadowed }
}
