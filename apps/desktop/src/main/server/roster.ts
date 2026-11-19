import {
  mainSessionKey,
  type Agent,
  type AssistantIndex,
  type Session,
} from '../../shared/assistant'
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

/** Each server bot's one conversation, under the key the store opens for a bot. */
export function serverSessions({ bots, conversations }: ServerRoster): Session[] {
  return conversations.flatMap((conversation) => {
    const bot = bots.find((candidate) => candidate.id === conversation.bot)
    if (!bot || conversation.kind !== 'main') return []
    return [
      {
        key: mainSessionKey(bot.id),
        agentId: bot.id,
        title: bot.name,
        preview: conversation.preview ?? '',
        updatedAt: Date.parse(conversation.lastAt ?? bot.createdAt),
        // Unread, the NEW divider, and running state for server bots come with task 1.14d.
        unread: false,
        unreadCount: 0,
        readThrough: null,
        running: false,
        briefing: false,
      },
    ]
  })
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
export function mergeRoster(
  index: AssistantIndex,
  roster: ServerRoster,
  server: { paired: boolean } = { paired: false },
): MergedRoster {
  const flagged = server.paired ? { ...index, serverPaired: true } : index
  if (roster.bots.length === 0) return { index: flagged, shadowed: [] }
  const gateway = new Set(index.agents.map((agent) => agent.id))
  const shadowed: string[] = []
  const agents: Agent[] = []
  for (const agent of serverAgents(roster)) {
    if (gateway.has(agent.id)) shadowed.push(agent.id)
    else agents.push(agent)
  }
  const shown = new Set(agents.map((agent) => agent.id))
  const sessions = serverSessions(roster).filter((session) => shown.has(session.agentId))
  return {
    index: {
      ...flagged,
      agents: [...index.agents, ...agents],
      sessions: [...index.sessions, ...sessions],
    },
    shadowed,
  }
}
