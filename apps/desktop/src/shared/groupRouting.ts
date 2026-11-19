/**
 * Group post routing (spec 0018, "Addressed posts").
 *
 * A post that addresses group members by name goes to each addressed bot's own
 * `agent:<id>:main` conversation, so the bot answers with its one memory and identity.
 * Everything else goes to the coordinator's group session as before.
 * {@link mergeGroupThread} is the data contract the group thread renders.
 */

import { isSilentAssistantText, mainSessionKey, type Message } from './assistant'
import type { BotGroup } from './groups'

export type GroupMemberName = {
  id: string
  /** Gateway name. */
  name: string
  /** Resolved display name (spec 0010); may equal `name`. */
  displayName: string
}

export type GroupMention = {
  agentId: string
  /** Offset of the mention in the post, used for order. */
  index: number
  via: 'id' | 'name' | 'leading-name'
}

export type GroupRoute =
  | { kind: 'coordinator'; sessionKey: string }
  | { kind: 'direct'; targets: { agentId: string; sessionKey: string }[] }

/** Letters, digits, `_` and `-` continue a name; anything else ends it. */
const NAME_CHAR = /[\p{L}\p{N}_-]/u

function endsAt(text: string, end: number): boolean {
  const next = text[end]
  return next === undefined || !NAME_CHAR.test(next)
}

/** Every spelling a member answers to, longest first so "Data Bot" wins over "Data". */
function spellings(members: readonly GroupMemberName[]) {
  const rows: { agentId: string; spelling: string; via: 'id' | 'name' }[] = []
  for (const member of members) {
    rows.push({ agentId: member.id, spelling: member.id, via: 'id' })
    for (const value of [member.displayName, member.name]) {
      const spelling = value.trim()
      if (spelling) rows.push({ agentId: member.id, spelling, via: 'name' })
    }
  }
  return rows.sort((a, b) => b.spelling.length - a.spelling.length)
}

function matchAt(text: string, at: number, rows: ReturnType<typeof spellings>) {
  for (const row of rows) {
    const end = at + row.spelling.length
    const slice = text.slice(at, end)
    if (slice.toLocaleLowerCase() === row.spelling.toLocaleLowerCase() && endsAt(text, end)) {
      return row
    }
  }
  return null
}

/**
 * Members a post addresses, in the order they appear: `@id`, `@Display Name`, and a
 * member's name at the very start of the post (`Research, …`). Unknown `@names`,
 * email addresses, and names later in the sentence address nobody.
 */
export function parseGroupMentions(
  text: string,
  members: readonly GroupMemberName[],
): GroupMention[] {
  const rows = spellings(members)
  const found: GroupMention[] = []
  const seen = new Set<string>()
  const add = (mention: GroupMention) => {
    if (seen.has(mention.agentId)) return
    seen.add(mention.agentId)
    found.push(mention)
  }
  const start = text.length - text.trimStart().length
  if (text[start] !== '@') {
    const leading = matchAt(text, start, rows)
    if (leading) add({ agentId: leading.agentId, index: start, via: 'leading-name' })
  }
  for (let at = text.indexOf('@'); at >= 0; at = text.indexOf('@', at + 1)) {
    const before = at > 0 ? text[at - 1] : undefined
    if (before !== undefined && NAME_CHAR.test(before)) continue
    const row = matchAt(text, at + 1, rows)
    if (row) add({ agentId: row.agentId, index: at, via: row.via })
  }
  return found.sort((a, b) => a.index - b.index)
}

/** Where a new group post goes. No known member addressed → the coordinator. */
export function routeGroupPost(
  group: Pick<BotGroup, 'sessionKey' | 'memberIds'>,
  members: readonly GroupMemberName[],
  text: string,
): GroupRoute {
  const inGroup = members.filter((member) => group.memberIds.includes(member.id))
  // A quoted reply (`> …` lines) addresses nobody; blanking keeps offsets.
  const unquoted = text.replace(/^>.*$/gm, (line) => ' '.repeat(line.length))
  const mentions = parseGroupMentions(unquoted, inGroup)
  if (mentions.length === 0) return { kind: 'coordinator', sessionKey: group.sessionKey }
  return {
    kind: 'direct',
    targets: mentions.map(({ agentId }) => ({ agentId, sessionKey: mainSessionKey(agentId) })),
  }
}

const GROUP_PREAMBLE_RE = /^\[Maru group:\s*.+\]$/
const DIRECT_MARKER_RE = /^\[Maru group direct: group-(\S+) post=(\S+)\]$/
const DIRECT_GROUP_NAME_RE = /^The user addressed you by name in the group chat "([^"]+)"\./
const USER_MESSAGE_LINE = 'User message:'

function normalizeNewlines(text: string): string {
  return text.includes('\r\n') ? text.replace(/\r\n/g, '\n') : text
}

function firstLine(text: string): string {
  const newline = text.indexOf('\n')
  return (newline < 0 ? text : text.slice(0, newline)).trim()
}

function textAfterUserMessageLine(text: string): string {
  const lines = text.split('\n')
  const body = lines.indexOf(USER_MESSAGE_LINE)
  return body < 0 ? '' : lines.slice(body + 1).join('\n')
}

/**
 * The text Maru sends to an addressed bot's main session. The first line is a
 * machine-readable marker; the user's words follow the `User message:` line verbatim.
 */
export function withDirectGroupPreamble(
  group: Pick<BotGroup, 'id' | 'name'>,
  members: readonly GroupMemberName[],
  postId: string,
  userText: string,
): string {
  const roster = members.map((member) => `- ${member.id} (${member.displayName})`)
  return [
    `[Maru group direct: group-${group.id} post=${postId}]`,
    `The user addressed you by name in the group chat "${group.name}". Answer in your own words; Maru posts your reply in the group thread as your message. Do not relay it with sessions_send.`,
    'Members:',
    ...roster,
    USER_MESSAGE_LINE,
    userText,
  ].join('\n')
}

/** Reads the marker {@link withDirectGroupPreamble} writes; null for any other text. */
export function readDirectGroupMarker(
  text: string,
): { slug: string; postId: string; userText: string } | null {
  const normalized = normalizeNewlines(text)
  const match = DIRECT_MARKER_RE.exec(firstLine(normalized))
  if (!match?.[1] || !match[2]) return null
  return { slug: match[1], postId: match[2], userText: textAfterUserMessageLine(normalized) }
}

/** The words the user typed in a group or direct-group post. Other text is unchanged. */
export function stripGroupPostPreamble(text: string): string {
  const normalized = normalizeNewlines(text)
  const direct = readDirectGroupMarker(normalized)
  if (direct) return direct.userText
  if (!GROUP_PREAMBLE_RE.test(firstLine(normalized))) return text
  return textAfterUserMessageLine(normalized)
}

/** Reads the display name embedded in line 2 of {@link withDirectGroupPreamble}, if present. */
export function readDirectGroupName(text: string): string | null {
  const normalized = normalizeNewlines(text)
  const lines = normalized.split('\n')
  if (!DIRECT_MARKER_RE.test(lines[0]?.trim() ?? '')) return null
  const match = DIRECT_GROUP_NAME_RE.exec(lines[1]?.trim() ?? '')
  return match?.[1]?.trim() || null
}

/**
 * Strips a `[Maru group: …]` or `[Maru group direct: …]` preamble, returning
 * only the user's words. Already-clean text passes through unchanged.
 */
export function stripGroupPreamble(text: string): string {
  const normalized = normalizeNewlines(text)
  const newline = normalized.indexOf('\n')
  if (newline < 0) return text
  const first = normalized.slice(0, newline).trim()
  const direct = readDirectGroupMarker(normalized)
  if (direct) {
    const lines = normalized.split('\n')
    return lines.includes(USER_MESSAGE_LINE) ? direct.userText : lines.slice(1).join('\n')
  }
  if (!GROUP_PREAMBLE_RE.test(first)) return text
  const lines = normalized.split('\n')
  const body = lines.indexOf(USER_MESSAGE_LINE)
  return body >= 0 ? lines.slice(body + 1).join('\n') : lines.slice(1).join('\n')
}

function isVisibleDirectReply(message: Message): boolean {
  if (message.role !== 'assistant') return false
  if (message.failure) return true
  return !isSilentAssistantText(message.text) || message.attachments.length > 0
}

/**
 * True when a member's loaded transcript starts mid-turn: visible assistant
 * replies appear before the first user message, so the turn's group marker may
 * live on an older page.
 */
export function hasLeadingMidTurnReplies(messages: readonly Message[]): boolean {
  for (const message of messages) {
    if (message.role === 'user') return false
    if (isVisibleDirectReply(message)) return true
  }
  return false
}

/** One row of the group thread, oldest first. */
export type GroupThreadEntry = {
  /** For a direct post, `text` is the user's words without the preamble. */
  message: Message
  /** Bot that spoke; null for the user's own post. */
  speakerAgentId: string | null
  /** `group`: the coordinator session. `direct`: an addressed bot's main session. */
  source: 'group' | 'direct'
  /** Session the message lives in (for reactions, replies, reloads). */
  sessionKey: string
  /** Direct route only: ties a user post to the replies it asked for. */
  postId?: string
}

/** `rank` 0 = group session, 1 = direct post, 2 = direct reply; `seq` = read order. */
type Collected = GroupThreadEntry & { rank: 0 | 1 | 2; seq: number }

/**
 * Builds the group thread: the coordinator session plus every member's main-session
 * turns that carry this group's direct marker. Ordered by message timestamp (ms);
 * ties put the group session first, then the user's post, then replies. A post sent to several
 * bots shows once. A member's relayed copy of a direct reply (inter-session body in
 * the group session with the same text) is dropped, so nothing shows twice.
 *
 * The group session's own messages are passed through unchanged; the renderer keeps
 * attributing them as it does today (coordinator replies, inter-session members).
 */
export function mergeGroupThread(input: {
  group: Pick<BotGroup, 'id' | 'sessionKey' | 'coordinatorId' | 'memberIds'>
  groupMessages: readonly Message[]
  /** Main-session transcripts keyed by member agent id. */
  memberMessages: Readonly<Record<string, readonly Message[]>>
  /**
   * Controls whether leading mid-turn assistant replies (before the first user
   * message on a member's loaded pages) render at their own timestamps without
   * a `postId`. Defaults to `true` so replies never vanish; pass a member-id
   * set to hold back only members whose older-page lookup is still in flight.
   */
  includeOrphanReplies?: boolean | ReadonlySet<string>
}): GroupThreadEntry[] {
  const { group } = input
  const rows: Collected[] = []
  let seq = 0
  const directReplies = new Set<string>()
  const posts = new Map<string, Collected>()

  const allowsOrphans = (agentId: string): boolean => {
    const setting = input.includeOrphanReplies
    if (setting === undefined) return true
    return typeof setting === 'boolean' ? setting : setting.has(agentId)
  }

  for (const agentId of group.memberIds) {
    const messages = input.memberMessages[agentId] ?? []
    const sessionKey = mainSessionKey(agentId)
    let sawUser = false
    let postId: string | null = null
    const orphanFallback = allowsOrphans(agentId)
    for (const message of messages) {
      if (message.role === 'user') {
        sawUser = true
        const marker = readDirectGroupMarker(message.text)
        postId = marker?.slug === group.id ? marker.postId : null
        if (!marker || !postId) continue
        // A post sent to several bots shows once: the earliest copy.
        const earlier = posts.get(postId)
        if (earlier && earlier.message.timestamp <= message.timestamp) continue
        posts.set(postId, {
          message: { ...message, text: marker.userText },
          speakerAgentId: null,
          source: 'direct',
          sessionKey,
          postId,
          rank: 1,
          seq: seq++,
        })
        continue
      }
      if (!isVisibleDirectReply(message)) continue
      if (postId) {
        if (message.text.trim()) directReplies.add(`${agentId}\n${message.text.trim()}`)
        rows.push({
          message,
          speakerAgentId: agentId,
          source: 'direct',
          sessionKey,
          postId,
          rank: 2,
          seq: seq++,
        })
      } else if (!sawUser && orphanFallback) {
        if (message.text.trim()) directReplies.add(`${agentId}\n${message.text.trim()}`)
        rows.push({
          message,
          speakerAgentId: agentId,
          source: 'direct',
          sessionKey,
          rank: 2,
          seq: seq++,
        })
      }
    }
  }

  const groupRows: Collected[] = []
  for (const message of input.groupMessages) {
    const relayed = relayedFrom(message)
    if (relayed && directReplies.has(`${relayed.agentId}\n${relayed.body}`)) continue
    groupRows.push({
      message,
      speakerAgentId:
        message.role === 'assistant' ? group.coordinatorId : (relayed?.agentId ?? null),
      source: 'group',
      sessionKey: group.sessionKey,
      rank: 0,
      seq: groupRows.length,
    })
  }

  return [...groupRows, ...posts.values(), ...rows]
    .sort((a, b) => a.message.timestamp - b.message.timestamp || a.rank - b.rank || a.seq - b.seq)
    .map(({ rank: _rank, seq: _seq, ...entry }) => entry)
}

/** Inter-session bodies a member sent into the group session. */
function relayedFrom(message: Message): { agentId: string; body: string } | null {
  if (message.role !== 'user') return null
  const source = message.provenance?.sourceSessionKey ?? headerSource(message.text)
  const agentId = source ? /^agent:([^:]+):/.exec(source)?.[1] : undefined
  if (!agentId) return null
  return { agentId, body: stripInterSessionHeader(message.text) }
}

function headerSource(text: string): string | undefined {
  if (!text.trimStart().startsWith('[Inter-session message]')) return undefined
  return /\bsourceSession=([^\s\]]+)/.exec(text)?.[1]
}

/** Strips the OpenClaw inter-session header so the group thread can show the body. */
export function stripInterSessionHeader(text: string): string {
  const trimmed = text.trim()
  if (!trimmed.startsWith('[Inter-session message]')) return trimmed
  const lines = trimmed.split('\n')
  let start = 1
  if (lines[1]?.includes('This content was routed by OpenClaw')) {
    start = 2
    while (start < lines.length && lines[start]?.trim() === '') start += 1
  }
  return lines.slice(start).join('\n').trim() || trimmed
}
