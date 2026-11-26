import type { Message } from '../../shared/assistant'
import { botDisplayName, isHumanSlug } from '../../shared/botDisplayName'
import type { ConversationItem } from './conversationFeed'

export type ExchangeLine = {
  id: string
  sender: string
  text: string
  timestamp: number
}

export type ExchangeParty = {
  id: string
  name: string
}

export type ExchangeItem = {
  kind: 'exchange'
  key: string
  at: number
  /** Plain names, "{bot} ↔ {bot}", with no count. The row draws an avatar beside each name. */
  label: string
  parties: readonly ExchangeParty[]
  lines: readonly ExchangeLine[]
}

export type ExchangeNames = {
  selfName: string
  byId: Readonly<Record<string, string>>
}

const HEADER = /^Message from [^\n]+\n([\s\S]*)$/

export function exchangeNames(
  agents: readonly { id: string; name: string }[],
  selfId: string,
): ExchangeNames {
  const byId: Record<string, string> = {}
  for (const agent of agents) {
    const name = agent.name.trim()
    if (name.length > 0) byId[agent.id] = name
  }
  return { selfName: shownName(selfId, byId), byId }
}

function shownName(id: string, byId: Readonly<Record<string, string>>): string {
  return botDisplayName(byId[id], isHumanSlug(id) ? id : undefined)
}

/**
 * One closed row per exchange that already has a reply (two or more messages),
 * placed where its first message sat. A single message stays as its own row.
 * Messages to the person stay where they are. Empty rows are absorbed.
 */
export function foldExchanges(
  items: readonly ConversationItem[],
  names: ExchangeNames,
): ConversationItem[] {
  const groups = new Map<string, { bots: readonly string[]; members: Message[] }>()
  for (const item of items) {
    const message = carried(item)
    const id = message?.exchange?.id
    if (!message || !id) continue
    const group = groups.get(id)
    if (group) group.members.push(message)
    else groups.set(id, { bots: message.exchange?.bots ?? [], members: [message] })
  }

  const fold = new Set<string>()
  const dropIds = new Set<string>()
  for (const [id, group] of groups) {
    const count = linesOf(group.members, names).length
    if (count >= 2) fold.add(id)
    else if (count === 0) dropIds.add(id)
  }

  const emitted = new Set<string>()
  const out: ConversationItem[] = []
  let pending: ConversationItem[] = []

  const flush = () => {
    out.push(...pending)
    pending = []
  }
  const drop = () => {
    pending = []
  }

  for (const item of items) {
    if (item.kind === 'day-stamp' || item.kind === 'new-divider') {
      pending.push(item)
      continue
    }
    const message = carried(item)
    const id = message?.exchange?.id
    if (message && id && fold.has(id)) {
      if (!emitted.has(id)) {
        emitted.add(id)
        const group = groups.get(id)
        const lines = group ? linesOf(group.members, names) : []
        if (!group || lines.length < 2) {
          drop()
          continue
        }
        const parties = partiesOf(group.bots, names.byId)
        flush()
        out.push({
          kind: 'exchange',
          key: `exchange-${id}`,
          at: lines[0]?.timestamp ?? message.timestamp,
          label: disclosure(parties),
          parties,
          lines,
        })
      } else {
        drop()
      }
      continue
    }
    if (message && id && dropIds.has(id)) {
      drop()
      continue
    }
    if (message && id && bodyOf(message).length === 0) continue
    flush()
    out.push(item)
  }
  flush()
  return out
}

function carried(item: ConversationItem): Message | null {
  if (
    item.kind === 'bubble' ||
    item.kind === 'system-line' ||
    item.kind === 'system-event' ||
    item.kind === 'no-reply'
  ) {
    return item.message
  }
  return null
}

function linesOf(members: readonly Message[], names: ExchangeNames): ExchangeLine[] {
  const lines: ExchangeLine[] = []
  for (const message of members) {
    const text = bodyOf(message)
    if (text.length === 0) continue
    lines.push({
      id: message.id,
      sender: senderOf(message, names),
      text,
      timestamp: message.timestamp,
    })
  }
  return lines
}

function bodyOf(message: Message): string {
  const match = HEADER.exec(message.text)
  return (match?.[1] ?? message.text).trim()
}

function senderOf(message: Message, names: ExchangeNames): string {
  const session = message.provenance?.sourceSessionKey
  const agentId = session ? /^agent:([^:]+):/.exec(session)?.[1] : undefined
  if (agentId) return shownName(agentId, names.byId)
  if (message.role === 'assistant') return names.selfName
  return names.selfName
}

function partiesOf(
  bots: readonly string[],
  byId: Readonly<Record<string, string>>,
): ExchangeParty[] {
  const parties = bots.slice(0, 2).map((id) => ({ id, name: shownName(id, byId) }))
  return parties.length > 0 ? parties : [{ id: '', name: 'bots' }]
}

function disclosure(parties: readonly ExchangeParty[]): string {
  const left = parties[0]?.name ?? 'bots'
  const right = parties[1]?.name
  return right === undefined ? left : `${left} ↔ ${right}`
}
