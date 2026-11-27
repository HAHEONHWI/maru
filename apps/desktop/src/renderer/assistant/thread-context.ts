import { createContext } from 'react'
import type { Message, RunFailure } from '../../shared/assistant'
import type { GroupMemberName } from '../../shared/groupRouting'
import type { ArtifactVersions } from './artifactVersions'
import type { MessageTargets } from './messages'
import type { SessionReactions } from './reactions'

export const EMPTY_MENTION_MEMBERS: readonly GroupMemberName[] = []

export type MentionTarget = { kind: 'agent' | 'team'; id: string }

export const EMPTY_ARTIFACT_VERSIONS: ArtifactVersions = new Map()

export type MessageActions = {
  senderName(message: Message): string
  speakerAgentId?(message: Message): string | null
  reply(message: Message): void
  edit(message: Message): void
  regenerate(message: Message): void
  retryFailed?(failure: RunFailure): void
  changeModel?(): void
  react(message: Message, emoji: string): void
  targets: MessageTargets
  reactions: SessionReactions
}

export type ThreadServices = {
  actions: MessageActions | null
  mentionMembers: readonly GroupMemberName[]
  /** Teams a sent message can mention; `id` is the team id. */
  mentionTeams: readonly GroupMemberName[]
  /** Opens a mentioned bot or team. Without it, mentions are marked but not clickable. */
  openMention?(target: MentionTarget): void
  artifactVersions: ArtifactVersions
  has(messageId: string): boolean
  jumpTo(messageId: string): void
  announce(text: string): void
}

export const ThreadContext = createContext<ThreadServices>({
  actions: null,
  mentionMembers: EMPTY_MENTION_MEMBERS,
  mentionTeams: EMPTY_MENTION_MEMBERS,
  artifactVersions: EMPTY_ARTIFACT_VERSIONS,
  has: () => false,
  jumpTo: () => undefined,
  announce: () => undefined,
})

export const MESSAGE_SHORTCUTS = 'R C Shift+C E G J +'

const fullDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'full', timeStyle: 'short' })

export function formatFullDate(timestamp: number): string {
  return fullDate.format(timestamp).replace(/[\u202f\u00a0]/g, ' ')
}
