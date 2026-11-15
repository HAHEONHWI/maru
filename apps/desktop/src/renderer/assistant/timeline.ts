import type { Message, Run, RunState, RunStep, Subagent } from '../../shared/assistant'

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
  | { kind: 'bubble'; key: string; message: Message; delivery: Delivery }
  | { kind: 'system-line'; key: string; message: Message }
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

/** A user message and everything the agent posted before the next one. */
type Turn = { user: TimelineEntry | null; replies: TimelineEntry[] }

function splitTurns(entries: TimelineEntry[]): Turn[] {
  const turns: Turn[] = []
  for (const entry of entries) {
    const last = turns.at(-1)
    if (entry.message.role === 'user') turns.push({ user: entry, replies: [] })
    else if (last) last.replies.push(entry)
    else turns.push({ user: null, replies: [entry] })
  }
  return turns
}

function turnStart(turn: Turn): number {
  return turn.user ? turn.user.message.timestamp - CLOCK_SKEW_MS : -Infinity
}

function subagentsByTurn(turns: Turn[], subagents: Subagent[]): Subagent[][] {
  const byTurn = turns.map((): Subagent[] => [])
  for (const subagent of subagents) {
    const index = turns.findLastIndex((turn) => turnStart(turn) <= subagent.startedAt)
    byTurn[Math.max(index, 0)]?.push(subagent)
  }
  return byTurn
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

/** A run that ended without steps or subagents leaves nothing worth a row. */
function runWork(run: Run, subagents: Subagent[]): Work | null {
  const { state, startedAt, endedAt, steps } = run
  if (state !== 'running' && !steps.length && !subagents.length) return null
  return { state, startedAt, endedAt, steps, subagents }
}

function historyWork(turn: Turn, tools: Message[], subagents: Subagent[]): Work | null {
  if (!tools.length && !subagents.length) return null
  const running = subagents.some((subagent) => subagent.state === 'running')
  const times = [
    ...tools.map((tool) => tool.timestamp),
    ...subagents.map((subagent) => subagent.endedAt ?? subagent.startedAt),
  ]
  const lastReply = turn.replies.at(-1)?.message.timestamp ?? 0
  return {
    state: running ? 'running' : 'done',
    startedAt: turn.user?.message.timestamp ?? Math.min(...times),
    endedAt: running ? null : Math.max(lastReply, ...times),
    steps: tools.map(toolStep),
    subagents,
  }
}

/**
 * Lays out a transcript. Each turn's tool messages and subagents fold into one work item
 * under the user's message. The session's latest run stands in for that history in the
 * turn it answers, so live steps and saved tool messages never show twice.
 */
export function buildTimeline(input: {
  entries: TimelineEntry[]
  firstUnreadId: string | null
  /** The session's most recent run, in any state. */
  run: Run | null
  /** The run whose draft is still streaming. */
  draft: Run | null
  subagents: Subagent[]
  now: number
}): TimelineItem[] {
  const items: TimelineItem[] = []
  const turns = splitTurns(input.entries)
  const subagents = subagentsByTurn(turns, input.subagents)
  const lastTurn = turns.at(-1)
  const run =
    input.run &&
    lastTurn &&
    (input.run.state === 'running' || input.run.startedAt >= turnStart(lastTurn))
      ? input.run
      : null
  let previous: Message | undefined

  const pushMessage = ({ message, delivery }: TimelineEntry) => {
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
    items.push(
      message.role === 'system'
        ? { kind: 'system-line', key: message.id, message }
        : { kind: 'bubble', key: message.id, message, delivery },
    )
    previous = message
  }

  turns.forEach((turn, index) => {
    const tools = turn.replies.map((entry) => entry.message).filter((m) => m.role === 'tool')
    const turnRun = turn === lastTurn ? run : null
    const turnSubagents = subagents[index] ?? []
    const work =
      (turnRun && runWork(turnRun, turnSubagents)) ?? historyWork(turn, tools, turnSubagents)
    const pushWork = () => {
      if (!work) return
      const unreadTool = tools.find((tool) => tool.id === input.firstUnreadId)
      if (unreadTool) items.push({ kind: 'new-divider', key: `new-${unreadTool.id}` })
      const anchor = turn.user?.message.id ?? tools[0]?.id ?? turnRun?.runId ?? String(index)
      items.push({ kind: 'work', key: `work-${anchor}`, work })
    }
    if (turn.user) {
      pushMessage(turn.user)
      pushWork()
    }
    for (const reply of turn.replies) if (reply.message.role !== 'tool') pushMessage(reply)
    if (!turn.user) pushWork()
  })
  if (input.draft) {
    items.push({ kind: 'streaming-run', key: `run-${input.draft.runId}`, run: input.draft })
  }
  return items
}
