import {
  TERMINAL_WORKER_STATUSES,
  type WorkerStatus,
  type WorkerTurn,
  type WorkerView,
} from '@chaeyn/maru-jobs'
import type { RunStep } from '../../shared/assistant'
import type { RunsListing } from '../../shared/runs'
import { isRoutineWorker } from './jobEvents'
import type { ThreadItem } from './Thread'
import type { Work } from './timeline'

/** Run times come from the main process clock, message times from the Gateway's. */
const CLOCK_SKEW_MS = 5_000

const STATUS_LABELS: Record<WorkerStatus, string> = {
  queued: 'Queued',
  running: 'Running',
  waiting: 'Waiting',
  blocked: 'Blocked',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Stopped',
  stale: 'No recent update',
}

const KIND_LABELS: Record<WorkerView['kind'], string> = {
  terminal: 'Terminal',
  subagent: 'Subagent',
  'local-agent': 'Local agent',
  'cloud-agent': 'Cloud agent',
  ci: 'CI',
  pr: 'PR',
  cron: 'Routine',
  other: 'Worker',
}

const ENGINE_NAMES: Record<string, string> = {
  claude: 'Claude Code',
  'claude-code': 'Claude Code',
  cursor: 'Cursor',
  codex: 'Codex',
  agy: 'Antigravity',
}

export function isLiveWorker(worker: WorkerView): boolean {
  return !worker.stale && !TERMINAL_WORKER_STATUSES.has(worker.status)
}

export function workerStatusLabel(worker: WorkerView): string {
  return STATUS_LABELS[worker.stale ? 'stale' : worker.status]
}

/** Finished Workers leave the Workers list this long after their last update; their records stay. */
export const FINISHED_WORKER_TTL_MS = 3 * 24 * 60 * 60 * 1000

export type WorkerSections = {
  readonly running: readonly WorkerView[]
  readonly finished: readonly WorkerView[]
}

/**
 * The Workers list in two sections, newest first: live Workers (running or
 * needing input), then finished, failed, stopped, and stale ones updated in
 * the last three days.
 */
export function workerSections(workers: readonly WorkerView[], now: number): WorkerSections {
  const newest = (a: WorkerView, b: WorkerView) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
  return {
    running: workers.filter(isLiveWorker).sort(newest),
    finished: workers
      .filter(
        (worker) =>
          !isLiveWorker(worker) && now - Date.parse(worker.updatedAt) <= FINISHED_WORKER_TTL_MS,
      )
      .sort(newest),
  }
}

/** Workers the chat shows: everything the bot started, finished ones too, minus routine runs. */
export function chatWorkers(workers: readonly WorkerView[]): WorkerView[] {
  return workers
    .filter((worker) => !isRoutineWorker(worker))
    .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt))
}

/** Finished Workers stay in the chat's Worker dock this long after their last update. */
export const RECENT_WORKER_MS = 30 * 60 * 1000

/**
 * The chat's one Worker list above the composer. While any Worker runs it
 * lists only the running ones, so the "N running" header always counts its
 * rows. Recent finishes the owner has not seen never join that list: they
 * fold into a one-line "N Workers finished" summary, under the running list
 * or on its own once nothing runs. With neither, the dock is hidden.
 */
export type WorkerDock =
  | { readonly kind: 'hidden' }
  | {
      readonly kind: 'live'
      readonly running: readonly WorkerView[]
      readonly finished: readonly WorkerView[]
    }
  | { readonly kind: 'finished'; readonly finished: readonly WorkerView[] }

/**
 * What the owner has seen of a finished Worker: its id and how it ended.
 * Not a time, because a stale Worker's `updatedAt` is rewritten to now on
 * every poll and a settled one keeps its old `updatedAt`.
 */
export function workerEndKey(worker: WorkerView): string {
  return `${worker.id}:${worker.stale ? 'stale' : worker.status}`
}

export function workerDock(
  workers: readonly WorkerView[],
  now: number,
  seen: ReadonlySet<string>,
): WorkerDock {
  const shown = chatWorkers(workers)
  const running = shown.filter(isLiveWorker).reverse()
  const unseen = (worker: WorkerView) =>
    worker.seen === undefined
      ? !seen.has(workerEndKey(worker)) && now - Date.parse(worker.updatedAt) <= RECENT_WORKER_MS
      : !worker.seen
  const finished = shown
    .filter((worker) => !isLiveWorker(worker) && unseen(worker))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
  if (running.length > 0) return { kind: 'live', running, finished }
  if (finished.length > 0) return { kind: 'finished', finished }
  return { kind: 'hidden' }
}

export function workerCountLabel(count: number): string {
  return `${count} Worker${count === 1 ? '' : 's'}`
}

/** What runs the Worker, with the model when known: "Claude Code · Opus 5.5", "Cursor Cloud", "exec". */
export function workerEngineLabel(worker: WorkerView, model: string | null = null): string {
  const engine =
    worker.control?.kind === 'provider'
      ? worker.control.provider === 'cursor-cloud'
        ? 'Cursor Cloud'
        : 'GitHub'
      : worker.engine
        ? (ENGINE_NAMES[worker.engine] ?? worker.engine)
        : KIND_LABELS[worker.kind]
  return model ? `${engine} · ${model}` : engine
}

const TOOL_VERBS: Record<string, string> = {
  Read: 'Reading',
  Edit: 'Editing',
  MultiEdit: 'Editing',
  NotebookEdit: 'Editing',
  Write: 'Writing',
  Grep: 'Searching',
  Glob: 'Finding',
  WebFetch: 'Fetching',
  WebSearch: 'Searching',
  Task: 'Delegating',
  Agent: 'Delegating',
}

/** "Edit launch.mjs" reads "Editing launch.mjs" while live; a Bash description already reads as an action. */
function stepLine(turn: Extract<WorkerTurn, { kind: 'tool' }>, live: boolean): string {
  const detail = turn.title.startsWith(`${turn.tool} `)
    ? turn.title.slice(turn.tool.length + 1).trim()
    : ''
  if (!live || !detail) return turn.title
  if (turn.tool === 'Bash') return /^\p{Lu}/u.test(detail) ? detail : `Running ${detail}`
  const verb = TOOL_VERBS[turn.tool]
  return verb ? `${verb} ${detail}` : turn.title
}

const GLYPH_PREFIX = /^[\p{So}\u23bf*·•>❯|\s]+/u
const TUI_CHROME = /esc to interrupt|\? for shortcuts|bypass permissions|ctrl\+[a-z] to /i

/** A tail line worth showing: spinner and box glyphs stripped, at least one real word left. */
function meaningfulLine(line: string): string | null {
  if (TUI_CHROME.test(line)) return null
  const text = line.replace(GLYPH_PREFIX, '').trim()
  return /\p{L}{2}/u.test(text) ? text : null
}

/**
 * The one line under a Worker's title, or null when nothing meaningful is
 * known. A live Worker shows its latest step, then its progress; a finished
 * one its progress, then its last step. The raw output tail comes last, and
 * only a line with real words in it.
 */
export function workerActivityLine(worker: WorkerView): string | null {
  const live = isLiveWorker(worker)
  const lastStep = worker.transcript?.findLast((turn) => turn.kind === 'tool')
  const step = lastStep?.kind === 'tool' ? stepLine(lastStep, live) : null
  const progress = worker.progress?.trim() || null
  const output =
    worker.output
      ?.split('\n')
      .map(meaningfulLine)
      .findLast((line) => line !== null) ?? null
  return (live ? (step ?? progress) : (progress ?? step)) ?? output
}

/** What the launcher and reconcile write when a Worker's tmux window is gone. */
const WINDOW_CLOSED = 'tmux window closed'

/**
 * A Worker with a tmux window whose Maru run has ended is finished, even
 * when no supervisor wrote that into its record. So is one whose progress
 * already says its tmux window closed while its status still says running.
 */
export function settleWorker(worker: WorkerView, listing: RunsListing | null): WorkerView {
  if (!isLiveWorker(worker)) return worker
  if (worker.progress?.trim() === WINDOW_CLOSED) return { ...worker, status: 'done' }
  if (!worker.attach) return worker
  const runs = listing?.runs.filter((run) => run.id === worker.id) ?? []
  if (runs.length === 0 || runs.some((run) => run.live)) return worker
  return { ...worker, status: 'done' }
}

/** How long the Worker has run, or ran: finished Workers stop at their last update. */
export function workerElapsedMs(worker: WorkerView, now: number): number {
  const end = isLiveWorker(worker) ? now : Date.parse(worker.updatedAt)
  return Math.max(0, end - Date.parse(worker.startedAt))
}

/** The child session that holds a Worker's own conversation, when it has one. */
export function workerSessionKey(worker: WorkerView): string | null {
  return worker.control?.kind === 'session' ? worker.control.sessionKey : null
}

/** The step a Worker leaves in the "Worked for" trace of the turn that started it. */
function workerStartStep(worker: WorkerView): RunStep {
  const at = Date.parse(worker.startedAt)
  return {
    id: `worker-start:${worker.id}`,
    tool: 'worker',
    title: `Started Worker: ${worker.title}`,
    status: 'done',
    startedAt: at,
    endedAt: at,
    input: null,
    output: null,
  }
}

function itemWork(item: ThreadItem): Work | null {
  if (item.kind === 'work') return item.work
  if (item.kind === 'system-event') return item.work ?? null
  return null
}

function withSteps(item: ThreadItem, added: readonly RunStep[]): ThreadItem {
  const merge = (steps: readonly RunStep[]) =>
    [...steps, ...added].sort((a, b) => a.startedAt - b.startedAt)
  if (item.kind === 'work') {
    return { ...item, work: { ...item.work, steps: merge(item.work.steps) } }
  }
  if (item.kind === 'system-event' && item.work) {
    return { ...item, work: { ...item.work, steps: merge(item.work.steps) } }
  }
  return item
}

/**
 * Adds a "Started Worker: <title>" step to the work trace that was running
 * when each Worker started (the latest one, give or take clock skew). A
 * Worker another chat started, a Gateway subagent Worker (it already shows
 * as its spawn step or subagent row), and a Worker no trace covers get no
 * step; the Worker dock lists them all.
 */
export function placeWorkerStarts(
  items: readonly ThreadItem[],
  workers: readonly WorkerView[],
  sessionKey: string | null,
): ThreadItem[] {
  const added = new Map<number, RunStep[]>()
  for (const worker of chatWorkers(workers)) {
    if (worker.kind === 'subagent') continue
    if (worker.parentSessionKey && worker.parentSessionKey !== sessionKey) continue
    const startedAt = Date.parse(worker.startedAt)
    const at = items.findLastIndex((item) => {
      const work = itemWork(item)
      return (
        work !== null &&
        work.startedAt <= startedAt + CLOCK_SKEW_MS &&
        (work.endedAt ?? Infinity) + CLOCK_SKEW_MS >= startedAt
      )
    })
    if (at < 0) continue
    added.set(at, [...(added.get(at) ?? []), workerStartStep(worker)])
  }
  return items.map((item, index) => {
    const steps = added.get(index)
    return steps ? withSteps(item, steps) : item
  })
}
