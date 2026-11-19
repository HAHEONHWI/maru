import {
  isGatewayMessageId,
  isOwnerUserTurn,
  type Message,
  type ReplyRef,
} from '../../shared/assistant'
import { isSchedulerUserTurn } from './briefingFeed'
import { readSystemEvent } from './sysEvents'

/** Quick reactions offered on every message. */
export const REACTIONS = [
  { emoji: '👍', name: 'Thumbs up' },
  { emoji: '👎', name: 'Thumbs down' },
  { emoji: '❤️', name: 'Heart' },
  { emoji: '😂', name: 'Laughing' },
  { emoji: '🎉', name: 'Party' },
  { emoji: '🙏', name: 'Thanks' },
] as const

export function reactionName(emoji: string): string {
  return REACTIONS.find((reaction) => reaction.emoji === emoji)?.name ?? emoji
}

const EXCERPT_LENGTH = 140

/** One line of plain text for a reply chip or a quote, cut at a word near `max`. */
export function excerpt(text: string, max = EXCERPT_LENGTH): string {
  const line = markdownToPlain(text).replace(/\s+/g, ' ').trim()
  if (line.length <= max) return line
  const cut = line.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`
}

const LIST_MARKER = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/

/** The replied-to message as one plain line, uncut: the composer reply bar truncates by width. */
export function replyQuote(text: string): string {
  return markdownToPlain(text)
    .split('\n')
    .map((line) => line.replace(LIST_MARKER, ''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Turns Markdown into readable plain text: code keeps its content, links keep their text,
 * and emphasis, headings, quotes, and table rules lose their markers.
 */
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

/** A Markdown block quote of `text`, for replies the Gateway cannot link by id. */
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

/**
 * Which messages take Edit and Regenerate: the user's last message, and the agent's reply
 * after it. Both need Gateway ids, because the Gateway rewinds to the user message.
 */
export type MessageTargets = { editable: string | null; regenerable: string | null }

function isOwnerPrompt(message: Message): boolean {
  return isOwnerUserTurn(message) && !isSchedulerUserTurn(message) && !readSystemEvent(message)
}

export function messageTargets(messages: Message[], running: boolean): MessageTargets {
  if (running) return { editable: null, regenerable: null }
  const lastUser = messages.findLastIndex(isOwnerPrompt)
  const user = messages[lastUser]
  if (!user || !isGatewayMessageId(user.id)) return { editable: null, regenerable: null }
  const reply = messages
    .slice(lastUser + 1)
    .findLast((message) => message.role === 'assistant' && message.text.trim() !== '')
  return { editable: user.id, regenerable: reply?.id ?? null }
}

/** The user message an assistant reply answers, used by Regenerate. */
export function promptFor(messages: Message[], replyId: string): Message | null {
  const index = messages.findIndex((message) => message.id === replyId)
  return messages.slice(0, Math.max(index, 0)).findLast(isOwnerPrompt) ?? null
}

/**
 * The prompt that opened the newest turn, which a failed turn's Retry sends again.
 * Null when that row is not the owner's to resend.
 */
export function lastPrompt(messages: Message[]): Message | null {
  const opener = messages.findLast((message) => message.role === 'user')
  return opener && isOwnerPrompt(opener) ? opener : null
}

/** Removes `messageId` and everything after it, as `sessions.rewind` does on the Gateway. */
export function truncateAt(messages: Message[], messageId: string): Message[] {
  const index = messages.findIndex((message) => message.id === messageId)
  return index < 0 ? messages : messages.slice(0, index)
}
