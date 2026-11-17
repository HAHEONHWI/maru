import {
  isSilentAssistantText,
  type Message,
  type Run,
  type RunState,
  type RunStep,
  type Subagent,
} from '../../shared/assistant'
import { stripInterSessionHeader } from './groupPreamble'
import { readSystemEvent, type SystemEvent } from './sysEvents'

export type Delivery =
  { state: 'delivered' } | { state: 'sending' } | { state: 'failed'; error: string }

export type TimelineEntry = { message: Message; delivery: Delivery }

/** What the agent did for one turn: its tool steps and the subagents it started. */
export type Work = {
  state: RunState
  startedAt: number
  endedAt: number | null
  steps: RunStep[]
  subagents: Subagent[]
}

export type TimelineItem =
  | { kind: 'day-stamp'; key: string; label: string }
  | { kind: 'new-divider'; key: string }
  | { kind: 'topic-divider'; key: string }
  | {
      kind: 'bubble'
      key: string
      message: Message
      delivery: Delivery
      /** When set (group chats), the bubble shows this bot's avatar and name. */
      speakerAgentId?: string
    }
  | { kind: 'system-line'; key: string; message: Message }
  | { kind: 'system-event'; key: string; message: Message; event: SystemEvent }
  | { kind: 'work'; key: string; work: Work }
  | { kind: 'streaming-run'; key: string; run: Run }

const STAMP_GAP_MS = 30 * 60 * 1000

const DAY_MS = 24 * 60 * 60 * 1000

/** Run times come from the main process clock, message times from the Gateway's. */
const CLOCK_SKEW_MS = 5_000

const timeFormat = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' })
const weekdayFormat = new Intl.DateTimeFormat('en-US', { weekday: 'long' })
const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const dateYearFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
})

function plainSpaces(text: string): string {
  return text.replace(/[\u202f\u00a0]/g, ' ')
}

function startOfDay(timestamp: number): number {
  const date = new Date(timestamp)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

export function formatTime(timestamp: number): string {
  return plainSpaces(timeFormat.format(timestamp))
}

export function calendarDaysAgo(timestamp: number, now: number): number {
  return Math.round((startOfDay(now) - startOfDay(timestamp)) / DAY_MS)
}

export function formatStamp(timestamp: number, now: number): string {
  const time = formatTime(timestamp)
  const daysAgo = calendarDaysAgo(timestamp, now)
  if (daysAgo === 0) return `Today ${time}`
  if (daysAgo === 1) return `Yesterday ${time}`
  if (daysAgo === -1) return `Tomorrow ${time}`
  if (Math.abs(daysAgo) < 7) return `${weekdayFormat.format(timestamp)} ${time}`
  const sameYear = new Date(timestamp).getFullYear() === new Date(now).getFullYear()
  const date = (sameYear ? dateFormat : dateYearFormat).format(timestamp)
  return plainSpaces(`${date}, ${time}`)
}

function needsStamp(previous: Message | undefined, message: Message): boolean {
  if (!previous) return true
  if (message.timestamp - previous.timestamp > STAMP_GAP_MS) return true
  return startOfDay(previous.timestamp) !== startOfDay(message.timestamp)
}

/**
 * Picks the message the NEW divider sits above. With no read mark, the unread
 * part is the agent's reply block after the user's last message.
 */
export function firstUnreadId(messages: Message[], lastReadAt: number | null): string | null {
  let index: number
  if (lastReadAt === null) {
    const lastUser = messages.findLastIndex((message) => message.role === 'user')
    index = lastUser + 1 < messages.length ? lastUser + 1 : -1
  } else {
    index = messages.findIndex(
      (message) => message.role !== 'user' && message.timestamp > lastReadAt,
    )
  }
  return index > 0 ? (messages[index]?.id ?? null) : null
}

/**
 * A work item before layout. `at` is the index of the entry it sits in front of;
 * `entries.length` puts it at the end.
 */
type Unit = { key: string; at: number; claims: Set<string>; work: Work; fromRun: boolean }

const SPAWN_TITLE = 'Sub-agent '

function isTool(entry: TimelineEntry | undefined): boolean {
  return entry?.message.role === 'tool'
}

function isReply(entry: TimelineEntry | undefined): boolean {
  return !!entry && entry.message.role !== 'user' && entry.message.role !== 'tool'
}

/**
 * Rows the chat thread should not show as bubbles: tools, silent acks.
 * Host-generated `display: false` user rows become system events instead of
 * disappearing, so callers check `readSystemEvent` before hiding.
 */
function isHiddenBubble(entry: TimelineEntry): boolean {
  const { message } = entry
  if (message.role === 'tool') return true
  if (readSystemEvent(message)) return false
  if (message.display === false) return true
  if (
    message.role === 'assistant' &&
    isSilentAssistantText(message.text) &&
    message.attachments.length === 0
  ) {
    return true
  }
  return false
}

/**
 * A turn is a user message and everything after it up to the next one. Turn -1 holds
 * whatever comes before the first user message.
 */
class Turns {
  private readonly starts: number[]

  constructor(private readonly entries: TimelineEntry[]) {
    this.starts = entries.flatMap((entry, index) => (entry.message.role === 'user' ? [index] : []))
  }

  /** The turn under way at `time`. */
  at(time: number): number {
    return this.starts.findLastIndex(
      (index) => (this.entries[index]?.message.timestamp ?? 0) - CLOCK_SKEW_MS <= time,
    )
  }

  /** The turn a unit sitting in front of entry `at` shows in. */
  holding(at: number): number {
    return this.starts.findLastIndex((start) => start < at)
  }

  /** The turn's first entry index and the index where it ends. */
  range(turn: number): { from: number; to: number } {
    return {
      from: turn < 0 ? 0 : (this.starts[turn] ?? 0),
      to: this.starts[turn + 1] ?? this.entries.length,
    }
  }
}

function toolStep(message: Message): RunStep {
  return {
    id: message.id,
    tool: message.tool?.tool ?? 'tool',
    title: message.tool?.title || message.text,
    status: message.error ? 'error' : 'done',
    startedAt: message.timestamp,
    endedAt: message.timestamp,
    input: message.tool?.input ?? null,
    output: message.tool?.output ?? null,
  }
}

/**
 * A run sits where its first tool message is. Without one, it sits in front of the reply
 * it produced: for a live run the first reply since it started (the saved reply can land
 * before the run's final push), for a finished run the reply it ended with. With no such
 * reply it closes its turn.
 */
function runUnit(run: Run, entries: TimelineEntry[], turns: Turns): Unit {
  const claims = new Set(run.steps.map((step) => step.id))
  let at = entries.findIndex((entry) => isTool(entry) && claims.has(entry.message.id))
  if (at < 0) {
    const { from, to } = turns.range(turns.at(run.startedAt))
    const since =
      (run.state === 'running' ? run.startedAt : (run.endedAt ?? run.startedAt)) - CLOCK_SKEW_MS
    at = entries.findIndex(
      (entry, index) =>
        index >= from && index < to && isReply(entry) && entry.message.timestamp >= since,
    )
    if (at < 0) at = to
  }
  const { runId, state, startedAt, endedAt, steps } = run
  const work: Work = { state, startedAt, endedAt, steps, subagents: [] }
  return { key: `work-${runId}`, at, claims, work, fromRun: true }
}

/** Saved tool messages that no known run covers, one unit per unbroken stretch. */
function historyUnits(entries: TimelineEntry[], claimed: Set<string>): Unit[] {
  const units: Unit[] = []
  let stretch: Message[] = []
  const close = (next: number) => {
    const first = stretch[0]
    const last = stretch.at(-1)
    if (first && last) {
      const reply = entries[next]
      const endedAt = isReply(reply) ? (reply?.message.timestamp ?? 0) : last.timestamp
      units.push({
        key: `work-${first.id}`,
        at: next - stretch.length,
        claims: new Set(stretch.map((message) => message.id)),
        work: {
          state: 'done',
          startedAt: first.timestamp,
          endedAt,
          steps: stretch.map(toolStep),
          subagents: [],
        },
        fromRun: false,
      })
    }
    stretch = []
  }
  entries.forEach((entry, index) => {
    if (isTool(entry) && !claimed.has(entry.message.id)) stretch.push(entry.message)
    else close(index)
  })
  close(entries.length)
  return units
}

/**
 * Matches a subagent to the spawn step whose result names its session, else to a spawn step
 * with its label in the same turn (labels repeat across turns), else to the latest work in its
 * turn that began before it.
 */
function homeFor(subagent: Subagent, units: Unit[], turns: Turns): Unit | undefined {
  const title = `${SPAWN_TITLE}${subagent.label}`
  const turn = turns.at(subagent.startedAt)
  const inTurn = units.filter((unit) => turns.holding(unit.at) === turn)
  return (
    units.find((unit) =>
      unit.work.steps.some(
        (step) =>
          step.title.startsWith(SPAWN_TITLE) && !!step.output?.includes(subagent.sessionKey),
      ),
    ) ??
    inTurn.find((unit) => unit.work.steps.some((step) => step.title === title)) ??
    inTurn
      .filter((unit) => unit.work.startedAt - CLOCK_SKEW_MS <= subagent.startedAt)
      .sort((a, b) => b.work.startedAt - a.work.startedAt)[0]
  )
}

function placeSubagents(subagents: Subagent[], units: Unit[], turns: Turns): Unit[] {
  const strays = new Map<number, Unit>()
  for (const subagent of [...subagents].sort((a, b) => a.startedAt - b.startedAt)) {
    const home = homeFor(subagent, units, turns)
    if (home) {
      home.work.subagents.push(subagent)
      continue
    }
    const { to } = turns.range(turns.at(subagent.startedAt))
    const stray = strays.get(to) ?? {
      key: `work-${subagent.sessionKey}`,
      at: to,
      claims: new Set<string>(),
      work: {
        state: 'done',
        startedAt: subagent.startedAt,
        endedAt: null,
        steps: [],
        subagents: [],
      },
      fromRun: false,
    }
    stray.work.subagents.push(subagent)
    strays.set(to, stray)
  }
  return [...units, ...strays.values()]
}

/** History work stays live while a subagent it started is still running. */
function settle(unit: Unit): Unit {
  if (unit.fromRun) return unit
  const { work } = unit
  const running = work.subagents.some((subagent) => subagent.state === 'running')
  const ends = [
    work.endedAt ?? work.startedAt,
    ...work.subagents.map((subagent) => subagent.endedAt ?? subagent.startedAt),
  ]
  return {
    ...unit,
    work: {
      ...work,
      state: running ? 'running' : 'done',
      endedAt: running ? null : Math.max(...ends),
    },
  }
}

/** A run that ended without steps or subagents leaves nothing worth a row. */
function isEmpty({ work }: Unit): boolean {
  return work.state !== 'running' && !work.steps.length && !work.subagents.length
}

/** Places New-chat topic marks before the first item at or after each stamp. */
export function applyTopicDividers(
  items: TimelineItem[],
  topicAt: readonly number[],
): TimelineItem[] {
  if (!topicAt.length) return items
  const stamps = [...topicAt].sort((a, b) => a - b)
  const result: TimelineItem[] = []
  let index = 0
  const flushBefore = (timestamp: number) => {
    while (index < stamps.length && (stamps[index] ?? 0) <= timestamp) {
      const at = stamps[index++]
      result.push({ kind: 'topic-divider', key: `topic-${String(at)}` })
    }
  }
  for (const item of items) {
    const timestamp =
      item.kind === 'bubble' || item.kind === 'system-line'
        ? item.message.timestamp
        : item.kind === 'work'
          ? item.work.startedAt
          : item.kind === 'streaming-run'
            ? item.run.startedAt
            : null
    if (timestamp !== null) flushBefore(timestamp)
    result.push(item)
  }
  flushBefore(Number.POSITIVE_INFINITY)
  return result
}

/**
 * Lays out a transcript with one work item per run. Live steps and saved tool messages share
 * the tool call id, so a run claims its saved tool messages and nothing shows twice. Saved
 * tool messages from runs the panel never saw group by unbroken stretch.
 */
export function buildTimeline(input: {
  entries: TimelineEntry[]
  firstUnreadId: string | null
  /** The session's runs, in any state. */
  runs: Run[]
  /** The run whose draft is still streaming. */
  draft: Run | null
  subagents: Subagent[]
  now: number
  /** Local New-chat topic marks (epoch ms) for this session. */
  topicAt?: readonly number[]
  /**
   * Group thread mode: inter-session member replies become attributed bubbles
   * (sending bot avatar/name) instead of collapsed system events.
   */
  group?: { coordinatorId: string } | null
}): TimelineItem[] {
  const { entries } = input
  const items: TimelineItem[] = []
  const turns = new Turns(entries)
  const runUnits = [...input.runs]
    .sort((a, b) => a.startedAt - b.startedAt)
    .map((run) => runUnit(run, entries, turns))
  const claimed = new Set(runUnits.flatMap((unit) => [...unit.claims]))
  const units = placeSubagents(
    input.subagents,
    [...runUnits, ...historyUnits(entries, claimed)],
    turns,
  )
    .map(settle)
    .filter((unit) => !isEmpty(unit))
    .sort((a, b) => a.at - b.at || a.work.startedAt - b.work.startedAt)
  let previous: Message | undefined

  const pushUnits = (index: number) => {
    for (const unit of units) {
      if (unit.at !== index) continue
      if (input.firstUnreadId && unit.claims.has(input.firstUnreadId)) {
        items.push({ kind: 'new-divider', key: `new-${input.firstUnreadId}` })
      }
      items.push({ kind: 'work', key: unit.key, work: unit.work })
    }
  }

  const pushStamp = (message: Message) => {
    if (message.id === input.firstUnreadId) {
      items.push({ kind: 'new-divider', key: `new-${message.id}` })
    }
    if (needsStamp(previous, message)) {
      items.push({
        kind: 'day-stamp',
        key: `stamp-${message.id}`,
        label: formatStamp(message.timestamp, input.now),
      })
    }
  }

  const pushMessage = ({ message, delivery }: TimelineEntry) => {
    pushStamp(message)
    const systemEvent = readSystemEvent(message)
    if (
      systemEvent &&
      input.group &&
      (systemEvent.kind === 'inter-session' || systemEvent.kind === 'group-message') &&
      systemEvent.sourceAgentId
    ) {
      // Group thread: show the member's body as an attributed assistant bubble.
      const body = stripInterSessionHeader(message.text)
      const attributed: Message = {
        ...message,
        role: 'assistant',
        text: body,
        display: undefined,
        provenance: undefined,
      }
      items.push({
        kind: 'bubble',
        key: message.id,
        message: attributed,
        delivery,
        speakerAgentId: systemEvent.sourceAgentId,
      })
    } else if (systemEvent) {
      items.push({ kind: 'system-event', key: message.id, message, event: systemEvent })
    } else if (message.role === 'system') {
      items.push({ kind: 'system-line', key: message.id, message })
    } else if (input.group && message.role === 'assistant') {
      items.push({
        kind: 'bubble',
        key: message.id,
        message,
        delivery,
        speakerAgentId: input.group.coordinatorId,
      })
    } else {
      items.push({ kind: 'bubble', key: message.id, message, delivery })
    }
    previous = message
  }

  entries.forEach((entry, index) => {
    pushUnits(index)
    const toolEvent = entry.message.role === 'tool' ? readSystemEvent(entry.message) : null
    if (toolEvent) {
      pushStamp(entry.message)
      items.push({
        kind: 'system-event',
        key: `handoff-${entry.message.id}`,
        message: entry.message,
        event: toolEvent,
      })
      previous = entry.message
    }
    if (!isHiddenBubble(entry)) pushMessage(entry)
  })
  pushUnits(entries.length)
  if (input.draft) {
    items.push({ kind: 'streaming-run', key: `run-${input.draft.runId}`, run: input.draft })
  }
  return applyTopicDividers(items, input.topicAt ?? [])
}
