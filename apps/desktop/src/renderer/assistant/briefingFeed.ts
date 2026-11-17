import type { Message, MessageProvenance, Routine, Run, Subagent } from '../../shared/assistant'
import {
  buildTimeline,
  formatStamp,
  type Delivery,
  type TimelineEntry,
  type TimelineItem,
  type Work,
} from './timeline'

/** OpenClaw silent-reply and heartbeat-ack tokens that mean "nothing to show". */
const SILENT_OUTPUT_TOKENS = new Set(['NO_REPLY', 'HEARTBEAT_OK'])

/** Provenance `sourceTool` values that mark a scheduler or heartbeat wake. */
const SCHEDULER_SOURCE_TOOLS = new Set([
  'cron',
  'cron_execution',
  'heartbeat',
  'cron_failure_repair',
])

/** Leading `[cron:<id> <name>]` tag OpenClaw puts on scheduled prompts. */
const CRON_TAG_RE = /^\[cron:([^\s\]]+)(?:\s+([^\]]+))?\]/

/** Known transcript markers for internal wakes when provenance is missing. */
const WAKE_MARKERS = [
  '[OpenClaw heartbeat poll]',
  '[OpenClaw cron wake]',
  '[OpenClaw exec completion]',
  '[OpenClaw session event]',
] as const

export type BriefingRun = {
  /** Stable id for the card (assistant output id, or the wake prompt id when quiet). */
  id: string
  at: number
  routineName: string
  /** The assistant message to show; null when the run was quiet. */
  output: Message | null
  quiet: boolean
}

export type BriefingFeedItem =
  | { kind: 'day-stamp'; key: string; label: string }
  | { kind: 'new-divider'; key: string }
  | { kind: 'briefing-card'; key: string; run: BriefingRun }
  | { kind: 'quiet-line'; key: string; run: BriefingRun }
  | { kind: 'bubble'; key: string; message: Message; delivery: Delivery }
  | { kind: 'system-line'; key: string; message: Message }
  | { kind: 'work'; key: string; work: Work }
  | { kind: 'streaming-run'; key: string; run: Run }

export function isSilentBriefingOutput(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return true
  return SILENT_OUTPUT_TOKENS.has(trimmed.toUpperCase())
}

/**
 * True when a user turn came from the scheduler or heartbeat.
 * Prefer transcript provenance; fall back to known wake markers such as `[cron:…]`.
 */
export function isSchedulerUserTurn(message: Message): boolean {
  if (message.role !== 'user') return false
  if (message.display === false) return true
  if (isSchedulerProvenance(message.provenance)) return true
  return hasSchedulerTextMarker(message.text)
}

export function isSchedulerProvenance(provenance: MessageProvenance | undefined): boolean {
  if (!provenance || provenance.kind !== 'internal_system') return false
  const tool = provenance.sourceTool?.trim().toLowerCase()
  return !!tool && SCHEDULER_SOURCE_TOOLS.has(tool)
}

function hasSchedulerTextMarker(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  if (CRON_TAG_RE.test(trimmed)) return true
  return WAKE_MARKERS.some((marker) => trimmed === marker || trimmed.startsWith(`${marker}\n`))
}

/** Job id and display name from a `[cron:id name]` prefix or provenance. */
export function readCronTag(message: Message): { jobId: string; name: string | null } | null {
  const fromPrefix = parseCronTagText(message.provenance?.sourcePromptPrefix ?? message.text.trim())
  if (fromPrefix) return fromPrefix
  const jobId = message.provenance?.jobId
  return jobId ? { jobId, name: null } : null
}

function parseCronTagText(text: string): { jobId: string; name: string | null } | null {
  const match = CRON_TAG_RE.exec(text.trim())
  if (!match) return null
  return { jobId: match[1] ?? '', name: match[2]?.trim() || null }
}

export function routineNameForWake(
  message: Message,
  routines: readonly Routine[],
  sessionTitle: string | null,
): string {
  const tag = readCronTag(message)
  if (tag?.name) return tag.name
  if (tag?.jobId) {
    const byId = routines.find((routine) => routine.id === tag.jobId)
    if (byId?.name) return byId.name
  }
  const tool = message.provenance?.sourceTool?.toLowerCase()
  if (tool === 'heartbeat') return 'Heartbeat'
  if (sessionTitle?.trim()) return sessionTitle.trim()
  return 'Scheduled run'
}

/**
 * Lays out a briefing session as a feed of run cards (and quiet lines), not a bot chat.
 * Human follow-ups keep normal bubbles and work traces. Scheduler prompts stay hidden.
 */
export function buildBriefingFeed(input: {
  entries: TimelineEntry[]
  firstUnreadId: string | null
  runs: Run[]
  draft: Run | null
  subagents: Subagent[]
  now: number
  routines: readonly Routine[]
  sessionTitle: string | null
}): BriefingFeedItem[] {
  const segments = segmentEntries(input.entries)
  const items: BriefingFeedItem[] = []
  let previousStampAt: number | undefined

  const pushStamp = (at: number, key: string) => {
    if (
      previousStampAt !== undefined &&
      Math.abs(at - previousStampAt) < 30 * 60 * 1000 &&
      sameDay(previousStampAt, at)
    ) {
      return
    }
    items.push({ kind: 'day-stamp', key: `stamp-${key}`, label: formatStamp(at, input.now) })
    previousStampAt = at
  }

  for (const segment of segments) {
    if (segment.kind === 'scheduler') {
      const run = briefingRunFromTurn(segment.entries, input.routines, input.sessionTitle)
      if (!run) continue
      if (
        run.id === input.firstUnreadId ||
        segment.entries.some((entry) => entry.message.id === input.firstUnreadId)
      ) {
        items.push({ kind: 'new-divider', key: `new-${run.id}` })
      }
      pushStamp(run.at, run.id)
      items.push(
        run.quiet
          ? { kind: 'quiet-line', key: `quiet-${run.id}`, run }
          : { kind: 'briefing-card', key: `card-${run.id}`, run },
      )
      continue
    }

    const humanTimeline = buildTimeline({
      entries: segment.entries,
      firstUnreadId: unreadInEntries(input.firstUnreadId, segment.entries),
      runs: input.runs.filter((run) => runTouchesEntries(run, segment.entries)),
      draft: null,
      subagents: input.subagents.filter((sub) =>
        runTouchesEntries({ startedAt: sub.startedAt, steps: [] }, segment.entries),
      ),
      now: input.now,
    })
    for (const item of humanTimeline) {
      if (item.kind === 'day-stamp') {
        const at = stampTime(item, segment.entries) ?? previousStampAt ?? input.now
        pushStamp(at, item.key)
        continue
      }
      if (item.kind === 'streaming-run') continue
      items.push(item)
      if (item.kind === 'bubble' || item.kind === 'system-line') {
        previousStampAt = item.message.timestamp
      }
    }
  }

  if (input.draft) {
    items.push({ kind: 'streaming-run', key: `run-${input.draft.runId}`, run: input.draft })
  }
  return items
}

type Segment =
  { kind: 'scheduler'; entries: TimelineEntry[] } | { kind: 'human'; entries: TimelineEntry[] }

function segmentEntries(entries: TimelineEntry[]): Segment[] {
  const segments: Segment[] = []
  let index = 0
  while (index < entries.length) {
    const entry = entries[index]
    if (!entry) break

    if (entry.message.role === 'tool') {
      // Tools before a user turn belong to the following stretch; attach to the open human segment.
      const open = segments.at(-1)
      if (open?.kind === 'human') open.entries.push(entry)
      else segments.push({ kind: 'human', entries: [entry] })
      index += 1
      continue
    }

    if (entry.message.role === 'user' && isSchedulerUserTurn(entry.message)) {
      const end = turnEnd(entries, index)
      segments.push({ kind: 'scheduler', entries: entries.slice(index, end) })
      index = end
      continue
    }

    if (entry.message.role === 'user') {
      const end = turnEnd(entries, index)
      segments.push({ kind: 'human', entries: entries.slice(index, end) })
      index = end
      continue
    }

    // Orphan assistant/system (announce) — treat as a one-message scheduler card stretch.
    if (entry.message.role === 'assistant' || entry.message.role === 'system') {
      segments.push({ kind: 'scheduler', entries: [entry] })
      index += 1
      continue
    }

    index += 1
  }
  return segments
}

function turnEnd(entries: TimelineEntry[], start: number): number {
  let end = start + 1
  while (end < entries.length) {
    const next = entries[end]
    if (next && next.message.role === 'user') break
    end += 1
  }
  return end
}

function briefingRunFromTurn(
  entries: TimelineEntry[],
  routines: readonly Routine[],
  sessionTitle: string | null,
): BriefingRun | null {
  const prompt = entries.find((entry) => entry.message.role === 'user')?.message
  const replies = entries
    .map((entry) => entry.message)
    .filter((message) => message.role === 'assistant')
  // A wake with no assistant reply yet is still running; the streaming row covers it.
  if (replies.length === 0) return null
  const visible = replies.filter(
    (message) => !isSilentBriefingOutput(message.text) || message.attachments.length > 0,
  )
  const output = visible.at(-1) ?? null
  const quiet = output === null
  const anchor = output ?? replies.at(-1)
  if (!anchor) return null
  const wake =
    prompt ??
    ({
      id: anchor.id,
      role: 'user',
      text: '',
      timestamp: anchor.timestamp,
      attachments: [],
      error: false,
      tool: null,
    } satisfies Message)
  return {
    id: anchor.id,
    at: anchor.timestamp,
    routineName: routineNameForWake(wake, routines, sessionTitle),
    output,
    quiet,
  }
}

function unreadInEntries(firstUnreadId: string | null, entries: TimelineEntry[]): string | null {
  if (!firstUnreadId) return null
  return entries.some((entry) => entry.message.id === firstUnreadId) ? firstUnreadId : null
}

function runTouchesEntries(
  run: { startedAt: number; steps: { id: string }[] },
  entries: TimelineEntry[],
): boolean {
  if (entries.length === 0) return false
  const ids = new Set(entries.map((entry) => entry.message.id))
  if (run.steps.some((step) => ids.has(step.id))) return true
  const first = entries[0]?.message.timestamp ?? 0
  const last = entries.at(-1)?.message.timestamp ?? first
  return run.startedAt >= first - 5_000 && run.startedAt <= last + 120_000
}

function stampTime(
  item: Extract<TimelineItem, { kind: 'day-stamp' }>,
  entries: TimelineEntry[],
): number | null {
  const id = item.key.replace(/^stamp-/, '')
  return entries.find((entry) => entry.message.id === id)?.message.timestamp ?? null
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
