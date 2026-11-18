import {
  TERMINAL_WORKER_STATUSES,
  type WorkerStatus,
  type WorkerTurn,
  type WorkerView,
} from '@chaeyn/maru-jobs'
import type { RunsListing } from '../../shared/runs'
import { isRoutineWorker } from './jobEvents'
import type { ThreadItem } from './Thread'

/** The chat's Worker group: one compact row per Worker the bot started in that turn. */
export type WorkerGroupItem = {
  readonly kind: 'worker-group'
  readonly key: string
  readonly agentId: string
  readonly workers: readonly WorkerView[]
}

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

function plural(count: number): string {
  return `${count} Worker${count === 1 ? '' : 's'}`
}

export function workerGroupLabel(workers: readonly WorkerView[]): string {
  const live = workers.filter(isLiveWorker).length
  if (live === 0) return `Ran ${plural(workers.length)}`
  if (live === workers.length) return `Running ${plural(workers.length)}`
  return `Running ${live} of ${plural(workers.length)}`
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

/**
 * A Worker with a tmux window whose Maru run has ended is finished, even
 * when no supervisor wrote that into its record.
 */
export function settleWorker(worker: WorkerView, listing: RunsListing | null): WorkerView {
  if (!worker.attach || !isLiveWorker(worker)) return worker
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

const LEADS_TURN = new Set<ThreadItem['kind']>(['day-stamp', 'new-divider', 'topic-divider'])

/**
 * Puts each Worker under the bot's reply in the turn that started it: after
 * the last item of that turn, before the next user message and the stamps
 * that lead into it.
 */
export function placeWorkerGroups(
  items: readonly ThreadItem[],
  workers: readonly WorkerView[],
  agentId: string,
): ThreadItem[] {
  const userAt = items.flatMap((item, index) =>
    item.kind === 'bubble' && item.message.role === 'user'
      ? [{ index, timestamp: item.message.timestamp }]
      : [],
  )
  const turnEnd = (startedAt: number): number => {
    const turn = userAt.findLastIndex(({ timestamp }) => timestamp <= startedAt + CLOCK_SKEW_MS)
    const next = userAt[turn + 1]
    if (!next) return items.length
    let end = next.index
    while (end > 0 && LEADS_TURN.has(items[end - 1]?.kind ?? 'bubble')) end -= 1
    return end
  }
  const groups = new Map<number, WorkerView[]>()
  for (const worker of chatWorkers(workers)) {
    const at = turnEnd(Date.parse(worker.startedAt))
    groups.set(at, [...(groups.get(at) ?? []), worker])
  }
  const group = (at: number): ThreadItem[] => {
    const shown = groups.get(at)
    return shown
      ? [{ kind: 'worker-group', key: `workers-${shown[0]?.id}`, agentId, workers: shown }]
      : []
  }
  return [...items.flatMap((item, index) => [...group(index), item]), ...group(items.length)]
}
