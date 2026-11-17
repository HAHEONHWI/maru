import { isBriefingSession, type Message, type Routine, type Session } from '../../shared/assistant'
import { buildBriefingFeed, type BriefingFeedItem, type BriefingRun } from './briefingFeed'
import type { SystemEvent } from './sysEvents'
import {
  buildTimeline,
  formatStamp,
  type Delivery,
  type TimelineEntry,
  type TimelineItem,
} from './timeline'

/** Local Maru-side system event merged into a bot's conversation (spec 0018 phase 2). */
export type LocalSystemEvent = {
  id: string
  agentId: string
  at: number
  event: SystemEvent
}

export type ConversationItem = TimelineItem | BriefingFeedItem

type Stampable = { at: number; key: string }

function itemTimestamp(item: ConversationItem): number | null {
  switch (item.kind) {
    case 'bubble':
    case 'system-line':
    case 'system-event':
    case 'no-reply':
      return item.message.timestamp
    case 'work':
      return item.work.startedAt
    case 'streaming-run':
      return item.run.startedAt
    case 'briefing-card':
    case 'quiet-line':
      return item.run.at
    case 'day-stamp':
    case 'new-divider':
    case 'topic-divider':
      return null
  }
}

/** Entries for one briefing/cron session ready for `buildBriefingFeed`. */
export function entriesFromTranscript(
  messages: readonly Message[],
  outbox: readonly TimelineEntry[] = [],
): TimelineEntry[] {
  const delivered: TimelineEntry[] = messages.map((message) => ({
    message,
    delivery: { state: 'delivered' } satisfies Delivery,
  }))
  return [...delivered, ...outbox]
}

/**
 * Pulls routine result cards (and quiet lines) from a `:cron:` / `:briefing` transcript.
 * Scheduler prompts stay hidden; human follow-ups in those sessions are ignored here
 * because follow-ups belong in the bot's main conversation after M2.
 */
export function routineRunsFromSession(input: {
  messages: readonly Message[]
  routines: readonly Routine[]
  sessionTitle: string | null
  now: number
}): BriefingRun[] {
  const feed = buildBriefingFeed({
    entries: entriesFromTranscript(input.messages),
    firstUnreadId: null,
    runs: [],
    draft: null,
    subagents: [],
    now: input.now,
    routines: input.routines,
    sessionTitle: input.sessionTitle,
  })
  return feed.flatMap((item) =>
    item.kind === 'briefing-card' || item.kind === 'quiet-line' ? [item.run] : [],
  )
}

/** Briefing / cron sessions (and sticky routine session keys) that belong to one bot. */
export function agentRoutineSessions(
  sessions: readonly Session[],
  routines: readonly Routine[],
  agentId: string,
): Session[] {
  const byKey = new Map(sessions.map((session) => [session.key, session]))
  const keys = new Set<string>()
  for (const session of sessions) {
    if (session.agentId === agentId && session.briefing) keys.add(session.key)
  }
  for (const routine of routines) {
    if (routine.agentId !== agentId || !routine.sessionKey) continue
    if (isBriefingSession(routine.sessionKey) || byKey.has(routine.sessionKey)) {
      keys.add(routine.sessionKey)
    }
  }
  return [...keys]
    .map((key) => byKey.get(key))
    .filter((session): session is Session => !!session)
    .sort((a, b) => a.updatedAt - b.updatedAt)
}

function runItem(run: BriefingRun): BriefingFeedItem {
  return run.quiet
    ? { kind: 'quiet-line', key: `quiet-${run.id}`, run }
    : { kind: 'briefing-card', key: `card-${run.id}`, run }
}

function localEventItem(local: LocalSystemEvent): TimelineItem {
  const message: Message = {
    id: local.id,
    role: 'system',
    text: local.event.rawText,
    timestamp: local.at,
    attachments: [],
    error: false,
    tool: null,
  }
  return { kind: 'system-event', key: local.id, message, event: local.event }
}

/**
 * Merges the bot's main chat timeline with routine cards and local system events,
 * ordered by time. Walks the main timeline in order so NEW / topic dividers stay put;
 * inserts cards and local events at their timestamps. Day stamps are rebuilt.
 */
export function mergeConversationFeed(input: {
  mainItems: TimelineItem[]
  routineRuns: readonly BriefingRun[]
  localEvents: readonly LocalSystemEvent[]
  now: number
}): ConversationItem[] {
  const extras: { at: number; item: ConversationItem }[] = [
    ...input.routineRuns.map((run) => ({ at: run.at, item: runItem(run) })),
    ...input.localEvents.map((local) => ({ at: local.at, item: localEventItem(local) })),
  ].sort((a, b) => a.at - b.at || a.item.key.localeCompare(b.item.key))

  const items: ConversationItem[] = []
  let previousStampAt: number | undefined
  let extraIndex = 0

  const pushStamp = (at: number, key: string) => {
    if (
      previousStampAt !== undefined &&
      Math.abs(at - previousStampAt) < 30 * 60 * 1000 &&
      sameDay(previousStampAt, at)
    ) {
      return
    }
    items.push({ kind: 'day-stamp', key: `stamp-merge-${key}`, label: formatStamp(at, input.now) })
    previousStampAt = at
  }

  const flushExtrasThrough = (throughAt: number) => {
    while (extraIndex < extras.length) {
      const next = extras[extraIndex]
      if (!next || next.at > throughAt) break
      pushStamp(next.at, next.item.key)
      items.push(next.item)
      extraIndex += 1
    }
  }

  for (const item of input.mainItems) {
    if (item.kind === 'day-stamp') continue
    if (item.kind === 'new-divider' || item.kind === 'topic-divider') {
      items.push(item)
      continue
    }
    if (item.kind === 'streaming-run') {
      flushExtrasThrough(Number.POSITIVE_INFINITY)
      items.push(item)
      continue
    }
    const at = itemTimestamp(item)
    if (at === null) {
      items.push(item)
      continue
    }
    flushExtrasThrough(at)
    pushStamp(at, item.key)
    items.push(item)
  }
  flushExtrasThrough(Number.POSITIVE_INFINITY)
  return items
}

/** Routines-only filter: cards, quiet lines, and routine-related system events. */
export function filterRoutinesOnly(items: readonly ConversationItem[]): ConversationItem[] {
  const kept = items.filter((item) => {
    if (item.kind === 'briefing-card' || item.kind === 'quiet-line') return true
    if (item.kind === 'system-event') {
      return (
        item.event.kind === 'routine' ||
        item.event.kind === 'routine-lifecycle' ||
        item.event.kind === 'handoff'
      )
    }
    if (item.kind === 'day-stamp' || item.kind === 'new-divider') return true
    return false
  })
  // Drop day stamps that no longer sit above kept content.
  const result: ConversationItem[] = []
  for (let index = 0; index < kept.length; index += 1) {
    const item = kept[index]
    if (!item) continue
    if (item.kind === 'day-stamp') {
      const next = kept[index + 1]
      if (!next || next.kind === 'day-stamp' || next.kind === 'new-divider') continue
    }
    if (item.kind === 'new-divider') {
      const next = kept[index + 1]
      if (!next || next.kind === 'day-stamp' || next.kind === 'new-divider') continue
    }
    result.push(item)
  }
  return result
}

export function buildMainTimeline(input: {
  entries: TimelineEntry[]
  firstUnreadId: string | null
  runs: Parameters<typeof buildTimeline>[0]['runs']
  draft: Parameters<typeof buildTimeline>[0]['draft']
  subagents: Parameters<typeof buildTimeline>[0]['subagents']
  now: number
  topicAt?: readonly number[]
}): TimelineItem[] {
  return buildTimeline(input)
}

function sameDay(a: number, b: number): boolean {
  const left = new Date(a)
  const right = new Date(b)
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()
  )
}

/** Diff cron.list snapshots into lifecycle system events for the affected bots. */
export function diffRoutineEvents(
  previous: readonly Routine[],
  next: readonly Routine[],
  at: number,
  idPrefix: string,
): LocalSystemEvent[] {
  const prevById = new Map(previous.map((routine) => [routine.id, routine]))
  const nextById = new Map(next.map((routine) => [routine.id, routine]))
  const events: LocalSystemEvent[] = []
  let n = 0
  const push = (agentId: string | null, label: string, rawText: string) => {
    if (!agentId) return
    events.push({
      id: `${idPrefix}-routine-${String(++n)}`,
      agentId,
      at,
      event: { kind: 'routine-lifecycle', label, rawText },
    })
  }

  for (const [id, routine] of nextById) {
    const prior = prevById.get(id)
    if (!prior) {
      push(routine.agentId, `Routine created · ${routine.name}`, `Created routine ${routine.name}`)
      continue
    }
    if (prior.enabled !== routine.enabled) {
      push(
        routine.agentId,
        routine.enabled
          ? `Routine enabled · ${routine.name}`
          : `Routine disabled · ${routine.name}`,
        `${routine.enabled ? 'Enabled' : 'Disabled'} routine ${routine.name}`,
      )
    }
    if (prior.schedule !== routine.schedule || prior.cronExpr !== routine.cronExpr) {
      push(
        routine.agentId,
        `Routine changed · ${routine.name}`,
        `Schedule updated for ${routine.name}: ${routine.schedule}`,
      )
    } else if (prior.name !== routine.name) {
      push(
        routine.agentId,
        `Routine changed · ${routine.name}`,
        `Renamed routine from ${prior.name} to ${routine.name}`,
      )
    }
  }
  for (const [id, routine] of prevById) {
    if (nextById.has(id)) continue
    push(routine.agentId, `Routine deleted · ${routine.name}`, `Deleted routine ${routine.name}`)
  }
  return events
}

export type SettingsChangeNotice = {
  agentId: string
  label: string
  rawText: string
}

export function settingsChangeEvent(
  notice: SettingsChangeNotice,
  at: number,
  id: string,
): LocalSystemEvent {
  return {
    id,
    agentId: notice.agentId,
    at,
    event: { kind: 'settings', label: notice.label, rawText: notice.rawText },
  }
}

/** @internal test helper */
export function stampableKeys(items: readonly ConversationItem[]): Stampable[] {
  return items.flatMap((item) => {
    const at = itemTimestamp(item)
    return at === null ? [] : [{ at, key: item.key }]
  })
}
