import { createContext } from 'react'
import type { Message, RunFailure } from '../../shared/assistant'
import type { GroupMemberName } from '../../shared/groupRouting'
import type { MessageTargets } from './messages'
import type { SessionReactions } from './reactions'

export const EMPTY_MENTION_MEMBERS: readonly GroupMemberName[] = []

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
  has(messageId: string): boolean
  jumpTo(messageId: string): void
  announce(text: string): void
}

export const ThreadContext = createContext<ThreadServices>({
  actions: null,
  mentionMembers: EMPTY_MENTION_MEMBERS,
  has: () => false,
  jumpTo: () => undefined,
  announce: () => undefined,
})

export const MESSAGE_SHORTCUTS = 'R C Shift+C E G J +'

const fullDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'full', timeStyle: 'short' })

export function formatFullDate(timestamp: number): string {
  return fullDate.format(timestamp).replace(/[\u202f\u00a0]/g, ' ')
}
