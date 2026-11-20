import {
  isOwnerUserTurn,
  type ConnectCard,
  type DraftCard,
  isSilentAssistantText,
  type Message,
  type Run,
  type RunFailure,
  type RunState,
  type RunStep,
  type Subagent,
} from '../../shared/assistant'
import { parseBotId } from '../../shared/runs'
import {
  stripGroupPreamble,
  stripInterSessionHeader,
  targetFromSessionsSendInput,
} from './groupPreamble'
import type { BriefingFeedItem } from './briefingFeed'
import { readSystemEvent, type SystemEvent } from './sysEvents'

export type Delivery =
  { state: 'delivered' } | { state: 'sending' } | { state: 'failed'; error: string }

export type TimelineEntry = {
  message: Message
  delivery: Delivery
  /** Group thread (`mergeGroupThread`): bot that spoke, or `null` for the user's own post. */
  speakerAgentId?: string | null
  /** Group thread (`mergeGroupThread`): coordinator group session vs addressed member main. */
  source?: 'group' | 'direct'
  /** Group thread (`mergeGroupThread`): session the message lives in. */
  sessionKey?: string
  /** Group thread (`mergeGroupThread`): ties a direct post to the replies it asked for. */
  postId?: string
}

/** What the agent did for one turn: its tool steps and the subagents it started. */
export type Work = {
  state: RunState
  startedAt: number
  endedAt: number | null
  /** A Worker's recorded steps carry no times, so the header names no duration. */
  untimed?: true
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
  | { kind: 'connect-card'; key: string; message: Message; card: ConnectCard }
  | { kind: 'draft-card'; key: string; message: Message; card: DraftCard }
  | {
      kind: 'system-event'
      key: string
      message: Message
      event: SystemEvent
      /**
       * When an internal wake produced tools but no visible reply, the work
       * trace folds into this row ("… · handled silently") instead of a bare
       * "Worked for" block.
       */
      work?: Work
      handledSilently?: boolean
    }
  /** User-started turn that ended with NO_REPLY / empty assistant text. */
  | { kind: 'no-reply'; key: string; message: Message }
  | { kind: 'work'; key: string; work: Work }
  | { kind: 'streaming-run'; key: string; run: Run }
  | {
      kind: 'typing'
      key: string
      agentId: string
      work?: Work | null
      progress?: string | null
      writing?: boolean
    }
  /**
   * A turn the model failed to answer: the provider's error and the model that gave it.
   * `retry` is set on the newest turn only, where resending cannot cut later messages.
   */
  | { kind: 'run-error'; key: string; at: number; failure: RunFailure; retry: boolean }
  | BriefingFeedItem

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

function isVisibleAssistant(entry: TimelineEntry | undefined): boolean {
  if (!entry || entry.message.role !== 'assistant') return false
  if (isHiddenBubble(entry)) return false
  return true
}

/** One range per user turn: opener index → exclusive end (next user or end). */
function turnRanges(entries: TimelineEntry[]): { from: number; to: number }[] {
  const starts = entries.flatMap((entry, index) => (entry.message.role === 'user' ? [index] : []))
  return starts.map((from, index) => ({
    from,
    to: starts[index + 1] ?? entries.length,
  }))
}

function turnHasVisibleReply(entries: TimelineEntry[], from: number, to: number): boolean {
  for (let index = from + 1; index < to; index += 1) {
    if (isVisibleAssistant(entries[index])) return true
  }
  return false
}

function turnEndedSilently(entries: TimelineEntry[], from: number, to: number): boolean {
  for (let index = to - 1; index > from; index -= 1) {
    const entry = entries[index]
    if (!entry) continue
    if (entry.message.role === 'tool') continue
    if (entry.message.role === 'assistant') {
      if (entry.message.failure) return false
      return isSilentAssistantText(entry.message.text) && entry.message.attachments.length === 0
    }
    break
  }
  return false
}

function itemTimestamp(item: TimelineItem): number | null {
  switch (item.kind) {
    case 'bubble':
    case 'system-line':
    case 'connect-card':
    case 'draft-card':
    case 'system-event':
    case 'no-reply':
      return item.message.timestamp
    case 'work':
      return item.work.startedAt
    case 'streaming-run':
      return item.run.startedAt
    case 'run-error':
      return item.at
    case 'briefing-card':
      return item.run.at
    case 'day-stamp':
    case 'new-divider':
    case 'topic-divider':
    case 'typing':
      return null
  }
}

/**
 * Places New-topic marks before the first item at or after each stamp.
 * Consecutive stamps with no message between them collapse into one divider,
 * and trailing stamps with no following message are never rendered.
 */
export function applyTopicDividers(
  items: TimelineItem[],
  topicAt: readonly number[],
): TimelineItem[] {
  if (!topicAt.length) return items
  const stamps = [...topicAt].sort((a, b) => a - b)
  const result: TimelineItem[] = []
  let index = 0
  const flushBefore = (timestamp: number) => {
    let lastAt: number | undefined
    while (index < stamps.length && (stamps[index] ?? 0) <= timestamp) {
      lastAt = stamps[index++]
    }
    if (lastAt !== undefined) {
      result.push({ kind: 'topic-divider', key: `topic-${String(lastAt)}` })
    }
  }
  for (const item of items) {
    const timestamp = itemTimestamp(item)
    if (timestamp !== null) flushBefore(timestamp)
    result.push(item)
  }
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
  /** Local New topic marks (epoch ms) for this session. */
  topicAt?: readonly number[]
  group?: GroupThread | null
}): TimelineItem[] {
  if (input.group) return buildGroupTimeline({ ...input, group: input.group })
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

  const newestOpener = entries.findLast((entry) => entry.message.role === 'user')
  // Only the user's own newest prompt can be sent again; host wakes and routines cannot.
  const lastTurnStart =
    newestOpener && !readSystemEvent(newestOpener.message)
      ? entries.findLastIndex((entry) => entry.message.role === 'user')
      : entries.length
  /** Runs that failed live, placed where their work would sit, unless the transcript says so. */
  const failedRuns = new Map<number, Run[]>()
  for (const run of input.runs) {
    if (run.state !== 'error' || !run.error) continue
    const { from, to } = turns.range(turns.at(run.startedAt))
    const saved = entries
      .slice(from, to)
      .some(
        (entry) =>
          entry.message.failure && entry.message.timestamp >= run.startedAt - CLOCK_SKEW_MS,
      )
    if (saved) continue
    const at = runUnit(run, entries, turns).at
    failedRuns.set(at, [...(failedRuns.get(at) ?? []), run])
  }

  /** Work folded into an internal system-event row (no bare "Worked for"). */
  const collapsedWork = new Map<string, Work>()
  const collapsedUnitKeys = new Set<string>()
  /** User turns that need a "No reply" note after their work. */
  const noReplyAfter = new Map<number, Message>()

  for (const { from, to } of turnRanges(entries)) {
    const opener = entries[from]
    if (!opener || opener.message.role !== 'user') continue
    const systemEvent = readSystemEvent(opener.message)
    const visibleReply = turnHasVisibleReply(entries, from, to)
    const turnUnits = units.filter((unit) => unit.at > from && unit.at <= to)
    if (systemEvent && !visibleReply) {
      if (turnUnits.length > 0) {
        const merged = mergeTurnWork(turnUnits.map((unit) => unit.work))
        collapsedWork.set(opener.message.id, merged)
        for (const unit of turnUnits) collapsedUnitKeys.add(unit.key)
      } else {
        // Still mark silent handling when the wake produced only NO_REPLY.
        if (turnEndedSilently(entries, from, to)) {
          collapsedWork.set(opener.message.id, {
            state: 'done',
            startedAt: opener.message.timestamp,
            endedAt: entries[to - 1]?.message.timestamp ?? opener.message.timestamp,
            steps: [],
            subagents: [],
          })
        }
      }
      continue
    }
    if (!systemEvent && !visibleReply && turnEndedSilently(entries, from, to)) {
      const anchor = entries[to - 1]?.message ?? opener.message
      noReplyAfter.set(to, anchor)
    }
  }

  let previous: Message | undefined

  const pushUnits = (index: number) => {
    for (const unit of units) {
      if (unit.at !== index) continue
      if (collapsedUnitKeys.has(unit.key)) continue
      if (input.firstUnreadId && unit.claims.has(input.firstUnreadId)) {
        items.push({ kind: 'new-divider', key: `new-${input.firstUnreadId}` })
      }
      items.push({ kind: 'work', key: unit.key, work: unit.work })
    }
    const failed = failedRuns.get(index) ?? []
    for (const run of failed) {
      items.push({
        kind: 'run-error',
        key: `run-error-${run.runId}`,
        at: run.endedAt ?? run.startedAt,
        failure: { error: run.error ?? 'Run failed', model: run.failedModel ?? null },
        retry: index > lastTurnStart,
      })
    }
    const noReply = failed.length ? undefined : noReplyAfter.get(index)
    if (noReply) {
      items.push({ kind: 'no-reply', key: `no-reply-${noReply.id}`, message: noReply })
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
    if (message.connect) {
      items.push({ kind: 'connect-card', key: message.id, message, card: message.connect })
    } else if (message.draft) {
      items.push({ kind: 'draft-card', key: message.id, message, card: message.draft })
    } else if (message.card) {
      items.push({
        kind: 'briefing-card',
        key: message.id,
        run: {
          id: message.id,
          at: message.timestamp,
          routineName: message.card.name,
          output: message,
          steps: message.card.steps,
          error: message.card.error,
        },
      })
    } else if (systemEvent) {
      const folded = collapsedWork.get(message.id)
      const handledSilently = folded !== undefined
      const event = handledSilently
        ? { ...systemEvent, label: `${systemEvent.label} · handled silently` }
        : systemEvent
      items.push({
        kind: 'system-event',
        key: message.id,
        message,
        event,
        ...(folded && folded.steps.length + folded.subagents.length > 0 ? { work: folded } : {}),
        ...(handledSilently ? { handledSilently: true } : {}),
      })
    } else if (message.role === 'system') {
      items.push({ kind: 'system-line', key: message.id, message })
    } else {
      const presented = withAgentSpeaker(message)
      items.push({
        kind: 'bubble',
        key: message.id,
        message: presented.message,
        delivery,
        ...(presented.speakerAgentId ? { speakerAgentId: presented.speakerAgentId } : {}),
      })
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
    const { failure } = entry.message
    if (failure && entry.message.text.trim() === '') {
      pushStamp(entry.message)
      items.push({
        kind: 'run-error',
        key: `run-error-${entry.message.id}`,
        at: entry.message.timestamp,
        failure,
        retry: index > lastTurnStart,
      })
      previous = entry.message
    } else if (!isHiddenBubble(entry)) pushMessage(entry)
  })
  pushUnits(entries.length)
  if (input.draft) {
    items.push({ kind: 'streaming-run', key: `run-${input.draft.runId}`, run: input.draft })
  }
  return applyTopicDividers(items, input.topicAt ?? [])
}

export type GroupThread = {
  coordinatorId: string
  coordinatorSessionKey?: string
}

type GroupVisible =
  | { kind: 'bubble'; message: Message; delivery: Delivery; speakerAgentId?: string }
  | { kind: 'system-line'; message: Message }
  | { kind: 'system-event'; message: Message; event: SystemEvent }
  | { kind: 'run-error'; message: Message }

function cleanOwnerMessage(message: Message): Message {
  const text = stripGroupPreamble(message.text)
  return text === message.text ? message : { ...message, text }
}

function groupVisible(entry: TimelineEntry, group: GroupThread): GroupVisible | null {
  const { message, delivery } = entry
  if (entry.source === 'direct') {
    if (entry.speakerAgentId === null) {
      return { kind: 'bubble', message: cleanOwnerMessage(message), delivery }
    }
    if (message.failure && message.text.trim() === '') return { kind: 'run-error', message }
    if (isHiddenBubble(entry)) return null
    return {
      kind: 'bubble',
      message,
      delivery,
      ...(entry.speakerAgentId ? { speakerAgentId: entry.speakerAgentId } : {}),
    }
  }
  if (message.role === 'tool') return null
  if (message.failure && message.text.trim() === '') return { kind: 'run-error', message }
  if (isHiddenBubble(entry)) return null
  const systemEvent = readSystemEvent(message)
  if (
    systemEvent &&
    (systemEvent.kind === 'inter-session' || systemEvent.kind === 'group-message')
  ) {
    if (!systemEvent.sourceAgentId) return null
    const attributed: Message = {
      ...message,
      role: 'assistant',
      text: stripInterSessionHeader(message.text),
      display: undefined,
      provenance: undefined,
    }
    return {
      kind: 'bubble',
      message: attributed,
      delivery,
      speakerAgentId: systemEvent.sourceAgentId,
    }
  }
  if (systemEvent) return { kind: 'system-event', message, event: systemEvent }
  if (message.role === 'system') return { kind: 'system-line', message }
  if (message.role === 'assistant') {
    return {
      kind: 'bubble',
      message,
      delivery,
      speakerAgentId: entry.speakerAgentId ?? group.coordinatorId,
    }
  }
  if (message.role === 'user') {
    const presented = withAgentSpeaker(message)
    if (presented.speakerAgentId) {
      return {
        kind: 'bubble',
        message: presented.message,
        delivery,
        speakerAgentId: presented.speakerAgentId,
      }
    }
    if (!isOwnerUserTurn(message)) return { kind: 'bubble', message, delivery }
    return { kind: 'bubble', message: cleanOwnerMessage(message), delivery }
  }
  return { kind: 'bubble', message: cleanOwnerMessage(message), delivery }
}

function withAgentSpeaker(message: Message): { message: Message; speakerAgentId?: string } {
  const speakerAgentId = agentSpeakerId(message)
  if (!speakerAgentId) return { message }
  return { message: { ...message, role: 'assistant' }, speakerAgentId }
}

function agentSpeakerId(message: Message): string | null {
  if (message.role !== 'user' || isOwnerUserTurn(message) || message.senderKind === 'human') {
    return null
  }
  return parseBotId(message.senderId)
}

function agentIdFromSessionKey(sessionKey: string): string | null {
  return /^agent:([^:]+):/.exec(sessionKey)?.[1] ?? null
}

function runsForTyping(runs: readonly Run[], draft: Run | null): Run[] {
  const byId = new Map(runs.map((run) => [run.runId, run]))
  if (draft) byId.set(draft.runId, draft)
  return [...byId.values()]
}

function subagentsForRuns(runs: readonly Run[], subagents: readonly Subagent[]): Subagent[] {
  if (runs.length === 0 || subagents.length === 0) return []
  const sessions = new Set(runs.map((run) => run.sessionKey))
  return subagents.filter((subagent) => sessions.has(subagent.parentSessionKey))
}

function workForRuns(runs: readonly Run[], subagents: readonly Subagent[]): Work | null {
  if (runs.length === 0) return null
  const ordered = [...runs].sort((a, b) => a.startedAt - b.startedAt)
  const first = ordered[0]
  if (!first) return null
  return {
    state: 'running',
    startedAt: first.startedAt,
    endedAt: null,
    steps: ordered.flatMap((run) => run.steps),
    subagents: subagentsForRuns(ordered, subagents),
  }
}

const NON_WRITING_PROGRESS = /\b(?:thinking|waiting|starting|compacting)\b/i

export function isRunWritingText(run: Run): boolean {
  if (run.state !== 'running') return false
  if (isSilentAssistantText(run.draft)) return false
  if (run.steps.some((step) => step.status === 'running')) return false
  if (run.progress !== null && NON_WRITING_PROGRESS.test(run.progress)) return false
  return true
}

function progressForRuns(runs: readonly Run[]): string | null {
  for (let index = runs.length - 1; index >= 0; index -= 1) {
    const text = runs[index]?.progress?.trim()
    if (text) return text
  }
  return null
}

function typingRows(
  runs: readonly Run[],
  subagents: readonly Subagent[],
  group: GroupThread,
): TimelineItem[] {
  const working = new Set<string>()
  const agentRuns = new Map<string, Run[]>()
  const addRun = (agentId: string, run: Run) => {
    working.add(agentId)
    const list = agentRuns.get(agentId)
    if (!list) {
      agentRuns.set(agentId, [run])
    } else if (!list.includes(run)) {
      list.push(run)
    }
  }
  const onGroupSession = (run: Run) =>
    group.coordinatorSessionKey !== undefined && run.sessionKey === group.coordinatorSessionKey
  for (const run of runs) {
    if (run.state === 'running') {
      const agentId = run.agentId || agentIdFromSessionKey(run.sessionKey)
      if (agentId) addRun(agentId, run)
      if (onGroupSession(run)) addRun(group.coordinatorId, run)
    }
    for (const step of run.steps) {
      if (step.status !== 'running') continue
      if (step.tool.trim().toLowerCase() !== 'sessions_send') continue
      const target = targetFromSessionsSendInput(step.input)
      if (target) working.add(target)
    }
  }
  const ordered = [...working]
    .filter((id) => id !== group.coordinatorId)
    .sort((a, b) => a.localeCompare(b))
  if (working.has(group.coordinatorId)) ordered.unshift(group.coordinatorId)
  return ordered.map((agentId) => {
    const botRuns = agentRuns.get(agentId) ?? []
    const work = workForRuns(botRuns, subagents)
    const progress = progressForRuns(botRuns)
    const writing = botRuns.some(isRunWritingText)
    return {
      kind: 'typing',
      key: `typing-${agentId}`,
      agentId,
      ...(work ? { work } : {}),
      ...(progress ? { progress } : {}),
      ...(writing ? { writing: true } : {}),
    }
  })
}

function afterNewestUser(
  message: Message,
  index: number,
  newest: { timestamp: number; index: number } | null,
): boolean {
  if (!newest) return false
  if (message.timestamp !== newest.timestamp) return message.timestamp > newest.timestamp
  return index > newest.index
}

export function buildGroupTimeline(input: {
  entries: TimelineEntry[]
  firstUnreadId: string | null
  runs: Run[]
  draft: Run | null
  subagents?: Subagent[]
  now: number
  topicAt?: readonly number[]
  group: GroupThread
}): TimelineItem[] {
  const indexed = input.entries.map((entry, index) => ({ entry, index }))
  indexed.sort((a, b) => a.entry.message.timestamp - b.entry.message.timestamp || a.index - b.index)

  let newestUser: { timestamp: number; index: number } | null = null
  for (const row of indexed) {
    const { entry } = row
    const { message } = entry
    const isOwnerPost =
      (entry.source === 'direct' && entry.speakerAgentId === null) ||
      (entry.source !== 'direct' && isOwnerUserTurn(message) && !readSystemEvent(message))
    if (isOwnerPost) {
      newestUser = { timestamp: message.timestamp, index: row.index }
    }
  }

  const items: TimelineItem[] = []
  const usedKeys = new Set<string>()
  const uniqueKey = (base: string, entry: TimelineEntry, index: number): string => {
    if (!usedKeys.has(base)) {
      usedKeys.add(base)
      return base
    }
    const candidate = `${base}:${entry.sessionKey ?? String(index)}`
    const unique = usedKeys.has(candidate) ? `${candidate}:${String(index)}` : candidate
    usedKeys.add(unique)
    return unique
  }
  let previous: Message | undefined
  for (const { entry, index } of indexed) {
    const visible = groupVisible(entry, input.group)
    if (!visible) continue
    const { message } = entry
    const key = uniqueKey(message.id, entry, index)
    if (message.id === input.firstUnreadId) {
      items.push({ kind: 'new-divider', key: `new-${key}` })
    }
    if (needsStamp(previous, message)) {
      items.push({
        kind: 'day-stamp',
        key: `stamp-${key}`,
        label: formatStamp(message.timestamp, input.now),
      })
    }
    if (visible.kind === 'run-error') {
      items.push({
        kind: 'run-error',
        key: `run-error-${key}`,
        at: message.timestamp,
        failure: message.failure ?? { error: 'Run failed', model: null },
        retry: afterNewestUser(message, index, newestUser),
      })
    } else if (visible.kind === 'bubble') {
      items.push({
        kind: 'bubble',
        key,
        message: visible.message,
        delivery: visible.delivery,
        ...(visible.speakerAgentId ? { speakerAgentId: visible.speakerAgentId } : {}),
      })
    } else if (visible.kind === 'system-line') {
      items.push({ kind: 'system-line', key, message })
    } else {
      items.push({
        kind: 'system-event',
        key,
        message,
        event: visible.event,
      })
    }
    previous = message
  }

  items.push(
    ...typingRows(runsForTyping(input.runs, input.draft), input.subagents ?? [], input.group),
  )
  return applyTopicDividers(items, input.topicAt ?? [])
}

function mergeTurnWork(works: Work[]): Work {
  const first = works[0]
  const last = works.at(-1) ?? first
  if (!first || !last) {
    return { state: 'done', startedAt: 0, endedAt: 0, steps: [], subagents: [] }
  }
  const running = works.some((work) => work.state === 'running')
  return {
    state: running ? 'running' : 'done',
    startedAt: Math.min(...works.map((work) => work.startedAt)),
    endedAt: running ? null : Math.max(...works.map((work) => work.endedAt ?? work.startedAt)),
    steps: works.flatMap((work) => work.steps),
    subagents: works.flatMap((work) => work.subagents),
  }
}
