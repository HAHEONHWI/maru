import {
  isServerMessageId,
  isOwnerUserTurn,
  type Message,
  type ReplyRef,
} from '../../shared/assistant'
import { modelIdName } from '../../shared/chat-default'
import { isSchedulerUserTurn } from './briefingFeed'
import { readSystemEvent } from './sysEvents'
import { t, type MessageKey } from '../i18n'
import { usageLimitText } from './usageLimit'

export const REACTIONS: readonly { emoji: string; name: MessageKey }[] = [
  { emoji: '👍', name: 'chat.reaction.thumbsUp' },
  { emoji: '👎', name: 'chat.reaction.thumbsDown' },
  { emoji: '❤️', name: 'chat.reaction.heart' },
  { emoji: '😂', name: 'chat.reaction.laughing' },
  { emoji: '🎉', name: 'chat.reaction.party' },
  { emoji: '🙏', name: 'chat.reaction.thanks' },
]

export function reactionName(emoji: string): string {
  const reaction = REACTIONS.find((candidate) => candidate.emoji === emoji)
  return reaction ? t(reaction.name) : emoji
}

export function systemLineText(message: Message): string {
  if (message.newer) return t('system.updateNeeded.app')
  if (!message.modelFallback) return message.text
  const [, id, rawReason] = /^Switched to (.+?)(?: because ([\s\S]+))?$/.exec(message.text) ?? []
  if (!id) return message.text
  const model = modelIdName(id)
  const reason =
    rawReason === undefined ? undefined : (usageLimitText(rawReason, Date.now()) ?? rawReason)
  if (reason === 'the provider request failed') {
    return t('chat.modelFallback.providerFailed', { model })
  }
  if (reason === 'it failed') return t('chat.modelFallback.failed', { model })
  if (reason) return t('chat.modelFallback.reason', { model, reason })
  return t('chat.modelFallback.switched', { model })
}

const EXCERPT_LENGTH = 140

export function excerpt(text: string, max = EXCERPT_LENGTH): string {
  const line = markdownToPlain(text).replace(/\s+/g, ' ').trim()
  if (line.length <= max) return line
  const cut = line.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`
}

const LIST_MARKER = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/

export function replyQuote(text: string): string {
  return markdownToPlain(text)
    .split('\n')
    .map((line) => line.replace(LIST_MARKER, ''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function markdownToPlain(markdown: string): string {
  const lines: string[] = []
  let fence: string | null = null
  for (const line of markdown.split('\n')) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1]
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null
      else lines.push(line)
      continue
    }
    if (marker) {
      fence = marker
      continue
    }
    if (/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line)) continue
    lines.push(plainLine(line))
  }
  return lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function plainLine(line: string): string {
  return line
    .replace(/^\s{0,3}#{1,6}\s+/, '')
    .replace(/^(\s*>)+\s?/, '')
    .replace(/^(\s*)[*+]\s+/, '$1- ')
    .replace(/^\s*\|(.*)\|\s*$/, (_, cells: string) =>
      cells
        .split('|')
        .map((cell) => cell.trim())
        .join('\t'),
    )
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[^\w*])[*_](?=\S)([^*_\n]*?\S)[*_](?=[^\w*]|$)/g, '$1$2')
    .replace(/~~(.+?)~~/g, '$1')
}

export function quoteMarkdown(reply: ReplyRef): string {
  const head = reply.sender ? `${reply.sender} wrote:\n` : ''
  const quoted = `${head}${reply.text}`
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n')
  return `${quoted}\n\n`
}

export function replyRef(message: Message, sender: string): ReplyRef {
  return { id: message.id, text: message.text, sender }
}

export type MessageTargets = { editable: string | null; regenerable: string | null }

function isOwnerPrompt(message: Message): boolean {
  return (
    isOwnerUserTurn(message) &&
    !message.team &&
    !isSchedulerUserTurn(message) &&
    !readSystemEvent(message)
  )
}

export function messageTargets(messages: Message[], running: boolean): MessageTargets {
  if (running) return { editable: null, regenerable: null }
  const lastUser = messages.findLastIndex(isOwnerPrompt)
  const user = messages[lastUser]
  if (!user || !isServerMessageId(user.id)) return { editable: null, regenerable: null }
  const reply = messages
    .slice(lastUser + 1)
    .findLast((message) => message.role === 'assistant' && message.text.trim() !== '')
  return { editable: user.id, regenerable: reply?.id ?? null }
}

export function promptFor(messages: Message[], replyId: string): Message | null {
  const index = messages.findIndex((message) => message.id === replyId)
  return messages.slice(0, Math.max(index, 0)).findLast(isOwnerPrompt) ?? null
}

export function lastPrompt(messages: Message[]): Message | null {
  const opener = messages.findLast((message) => message.role === 'user')
  return opener && isOwnerPrompt(opener) ? opener : null
}

export function truncateAt(messages: Message[], messageId: string): Message[] {
  const index = messages.findIndex((message) => message.id === messageId)
  return index < 0 ? messages : messages.slice(0, index)
}
