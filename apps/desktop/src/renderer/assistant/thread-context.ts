import { createContext } from 'react'
import type { Message, RunFailure } from '../../shared/assistant'
import type { GroupMemberName } from '../../shared/groupRouting'
import type { MessageTargets } from './messages'
import type { SessionReactions } from './reactions'

export const EMPTY_MENTION_MEMBERS: readonly GroupMemberName[] = []

/** What a conversation lets its messages do. Threads without it (subagents) only copy. */
export type MessageActions = {
  senderName(message: Message): string
  /** Group chats: bot id that should appear on an attributed assistant bubble. */
  speakerAgentId?(message: Message): string | null
  reply(message: Message): void
  edit(message: Message): void
  regenerate(message: Message): void
  /** Runs the newest turn again after the model failed to answer it. */
  retryFailed?(failure: RunFailure): void
  /** Opens the composer's model menu, offered beside Retry on a failed turn. */
  changeModel?(): void
  react(message: Message, emoji: string): void
  targets: MessageTargets
  reactions: SessionReactions
}

/** Thread-level services every message uses. */
export type ThreadServices = {
  actions: MessageActions | null
  /** Group chats: member bots whose `@mentions` render as highlighted chips. Empty in 1:1 chats. */
  mentionMembers: readonly GroupMemberName[]
  /** Ids of the messages in the thread, to know whether a quoted one can be shown. */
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

/** Shortcuts on a focused message, shown in its label and in DESIGN.md. */
export const MESSAGE_SHORTCUTS = 'R C Shift+C E G J +'

const fullDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'full', timeStyle: 'short' })

export function formatFullDate(timestamp: number): string {
  return fullDate.format(timestamp).replace(/[\u202f\u00a0]/g, ' ')
}
