import {
  mainSessionKey,
  type Agent,
  type AssistantIndex,
  type Session,
} from '../../shared/assistant'
import type { MaruServerStatus } from '../../shared/connection'
import { SERVER_TEAM, teamSessionKey, type ServerTeam } from '../../shared/teams'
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

export function conversationSessionKey(conversation: {
  id: string
  bot: string
  kind: string
}): string | null {
  if (conversation.kind === 'main') return mainSessionKey(conversation.bot)
  if (conversation.kind === 'team') return teamSessionKey(conversation.bot, conversation.id)
  return null
}

export function serverSessions({ bots, conversations }: ServerRoster): Session[] {
  return conversations.flatMap((conversation) => {
    const bot = bots.find((candidate) => candidate.id === conversation.bot)
    const key = conversationSessionKey(conversation)
    if (!bot || !key) return []
    return [
      {
        key,
        agentId: bot.id,
        title: conversation.kind === 'main' ? bot.name : (conversation.title ?? 'Team'),
        preview: conversation.preview ?? '',
        updatedAt: Date.parse(conversation.lastAt ?? bot.createdAt),
        unread: conversation.unread > 0,
        unreadCount: conversation.unread,
        readThrough: null,
        readSeq: conversation.readSeq,
        running: false,
        briefing: false,
      },
    ]
  })
}

export function serverTeams({ bots, conversations }: ServerRoster): ServerTeam[] {
  const known = new Set(bots.map((bot) => bot.id))
  return conversations.flatMap((conversation) => {
    const members = conversation.members
    if (conversation.kind !== 'team' || !members || !known.has(conversation.bot)) return []
    const memberIds = [
      conversation.bot,
      ...members.map((member) => member.bot).filter((id) => id !== conversation.bot),
    ].filter((id) => known.has(id))
    const at = Date.parse(conversation.lastAt ?? '') || 0
    return [
      {
        id: conversation.id,
        name: conversation.title ?? 'Team',
        coordinatorId: conversation.bot,
        memberIds,
        sessionKey: teamSessionKey(conversation.bot, conversation.id),
        createdAt: at,
        updatedAt: at,
        backend: SERVER_TEAM,
      },
    ]
  })
}

export function serverUnreadTotal(roster: ServerRoster, hidden: ReadonlySet<string>): number {
  return serverSessions(roster)
    .filter((session) => !hidden.has(session.agentId))
    .reduce((sum, session) => sum + session.unreadCount, 0)
}

export type MergedRoster = {
  index: AssistantIndex
  /** Server bots left out because a Gateway bot has the same id. */
  shadowed: string[]
  unread: number
}

/**
 * The roster lists Gateway bots, then server bots. A bot belongs to exactly one
 * backend: when ids collide the Gateway bot stays, so an existing bot keeps
 * working unchanged until it is moved in phase 4 of spec 0027.
 */
export function mergeRoster(
  index: AssistantIndex,
  roster: ServerRoster,
  server: MaruServerStatus = { kind: 'off' },
): MergedRoster {
  const flagged = server.kind === 'off' ? index : { ...index, serverPaired: true, server }
  if (roster.bots.length === 0) return { index: flagged, shadowed: [], unread: 0 }
  const gateway = new Set(index.agents.map((agent) => agent.id))
  const shadowed: string[] = []
  const agents: Agent[] = []
  for (const agent of serverAgents(roster)) {
    if (gateway.has(agent.id)) shadowed.push(agent.id)
    else agents.push(agent)
  }
  const shown = new Set(agents.map((agent) => agent.id))
  const sessions = serverSessions(roster).filter((session) => shown.has(session.agentId))
  const teams = serverTeams(roster).filter((team) => team.memberIds.every((id) => shown.has(id)))
  return {
    index: {
      ...flagged,
      agents: [...index.agents, ...agents],
      sessions: [...index.sessions, ...sessions],
      ...(teams.length > 0 ? { serverTeams: teams } : {}),
    },
    shadowed,
    unread: serverUnreadTotal(roster, new Set(shadowed)),
  }
}
