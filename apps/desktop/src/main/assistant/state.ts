import { reduceReply, type ReplyEvent } from '@chaeyn/maru-openclaw-bridge/core'
import {
  isBriefingSession,
  isHistoricalMaruChat,
  mainSessionKey,
  type Agent,
  type AgentStatus,
  type AssistantIndex,
  type ConnectionState,
  type Routine,
  type Run,
  type RunFailure,
  type RunStep,
  type Session,
  type StepStatus,
  type Subagent,
} from '../../shared/assistant'
import { isSilentAssistantText } from './chatDisplay'
import {
  agentIdFromKey,
  readFailure,
  sessionRecord,
  type AgentFrame,
  type AgentProfile,
  type AgentSignal,
  type ChatEvent,
  type RunEnd,
  type SessionChange,
  type SessionRecord,
  type StepUpdate,
} from './parse'

type ReplyState = Parameters<typeof reduceReply>[0]

export type RunRecord = { run: Run; reply: ReplyState; phase: string | null; model: string | null }

export type ChildRecord = SessionRecord & { parentKey: string }

export type AssistantState = {
  connection: ConnectionState
  agents: ReadonlyMap<string, AgentProfile>
  sessions: ReadonlyMap<string, SessionRecord>
  children: ReadonlyMap<string, ChildRecord>
  routines: readonly Routine[]
  runs: ReadonlyMap<string, RunRecord>
}

export type AssistantEvent =
  | { type: 'connection'; connection: ConnectionState }
  | {
      type: 'index-loaded'
      agents: AgentProfile[]
      sessions: SessionRecord[]
      routines: Routine[]
      at: number
    }
  /** Roster from a later `agents.list`. Sessions of a bot that is gone are dropped. */
  | { type: 'agents-loaded'; agents: AgentProfile[] }
  | { type: 'routines-loaded'; routines: Routine[] }
  | { type: 'subagents-loaded'; parentKey: string; sessions: SessionRecord[]; at: number }
  | { type: 'session-changed'; change: SessionChange }
  /** The user read the session through the message at `through` (null keeps the old mark). */
  | { type: 'session-read'; sessionKey: string; through: number | null }
  /** A reply finished while the user was not reading the session. */
  | { type: 'unread-reply'; sessionKey: string }
  | { type: 'run-started'; runId: string; sessionKey: string; at: number }
  | { type: 'chat'; event: ChatEvent; at: number }
  | { type: 'agent'; frame: AgentFrame; at: number }

export const initialState: AssistantState = {
  connection: { kind: 'connecting' },
  agents: new Map(),
  sessions: new Map(),
  children: new Map(),
  routines: [],
  runs: new Map(),
}

const FINISHED_RUNS_KEPT = 30
const SUBAGENTS_PER_PARENT = 50

export function reduce(state: AssistantState, event: AssistantEvent): AssistantState {
  switch (event.type) {
    case 'connection':
      return { ...state, connection: event.connection }
    case 'index-loaded':
      return loadIndex(state, event)
    case 'agents-loaded':
      return applyAgents(state, event.agents)
    case 'routines-loaded':
      return { ...state, routines: event.routines }
    case 'subagents-loaded': {
      const children = event.sessions.map((record) => ({
        ...record,
        parentKey: record.parentKey ?? event.parentKey,
      }))
      return {
        ...state,
        children: withChildren(state.children, children),
        runs: settleRuns(state.runs, children, event.at),
      }
    }
    case 'session-changed':
      return changeSession(state, event.change)
    case 'session-read': {
      const record = findSession(state, event.sessionKey)
      if (!record) return state
      const read = {
        ...record,
        unread: false,
        unreadReplies: 0,
        readThrough: event.through ?? record.readThrough,
      }
      return sameFields(record, read) ? state : withSession(state, read)
    }
    case 'unread-reply': {
      const record = findSession(state, event.sessionKey)
      return record
        ? withSession(state, { ...record, unreadReplies: record.unreadReplies + 1 })
        : state
    }
    case 'run-started': {
      const existing = state.runs.get(event.runId)
      return existing
        ? state
        : withRun(state, newRun(state, event.runId, event.sessionKey, null, event.at))
    }
    case 'chat':
      return applyChat(state, event.event, event.at)
    case 'agent':
      return applyAgent(state, event.frame, event.at)
  }
}

function loadIndex(
  state: AssistantState,
  event: Extract<AssistantEvent, { type: 'index-loaded' }>,
): AssistantState {
  const children = event.sessions.filter(isChild)
  return {
    ...state,
    agents: new Map(event.agents.map((agent) => [agent.id, agent])),
    sessions: new Map(
      event.sessions
        .filter((record) => !isChild(record))
        .map((record) => [record.key, keepReading(record, state.sessions.get(record.key))]),
    ),
    children: children.length > 0 ? withChildren(state.children, children) : state.children,
    routines: event.routines,
    runs: settleRuns(state.runs, event.sessions, event.at),
  }
}

/** Keeps a map reference when every row still belongs to the roster. */
function scopedToAgents<T extends { agentId: string }>(
  records: ReadonlyMap<string, T>,
  ids: ReadonlySet<string>,
): ReadonlyMap<string, T> {
  if ([...records.values()].every((record) => ids.has(record.agentId))) return records
  return new Map([...records].filter(([, record]) => ids.has(record.agentId)))
}

function keepAgentOrder(
  current: ReadonlyMap<string, AgentProfile>,
  agents: readonly AgentProfile[],
): AgentProfile[] {
  const incoming = new Map(agents.map((agent) => [agent.id, agent]))
  const ordered: AgentProfile[] = []
  for (const id of current.keys()) {
    const next = incoming.get(id)
    if (next) ordered.push(next)
  }
  for (const agent of agents) {
    if (!current.has(agent.id)) ordered.push(agent)
  }
  return ordered
}

function applyAgents(state: AssistantState, agents: readonly AgentProfile[]): AssistantState {
  const ordered = keepAgentOrder(state.agents, agents)
  const ids = new Set(ordered.map((agent) => agent.id))
  return {
    ...state,
    agents: new Map(ordered.map((agent) => [agent.id, agent])),
    sessions: scopedToAgents(state.sessions, ids),
    children: scopedToAgents(state.children, ids),
  }
}

// A reloaded row that is no longer running ends the run we lost track of while disconnected.
function settleRuns(
  runs: ReadonlyMap<string, RunRecord>,
  loaded: readonly SessionRecord[],
  at: number,
): ReadonlyMap<string, RunRecord> {
  const rows = new Map(loaded.map((record) => [record.key, record]))
  const settled = new Map(runs)
  for (const [runId, record] of runs) {
    const row = rows.get(record.run.sessionKey)
    if (record.run.state !== 'running' || !row || row.running) continue
    const outcome = row.outcome ?? 'done'
    const error = outcome === 'error' ? 'Run failed while disconnected' : null
    settled.set(runId, endRun(record, { outcome, error, reply: null }, at))
  }
  return settled
}

/**
 * The Gateway's `unread` flag is the read state across devices; Maru keeps how many replies are
 * unread and how far the user read. A flag that turns false means the session was read elsewhere.
 */
function keepReading(next: SessionRecord, previous: SessionRecord | undefined): SessionRecord {
  if (!previous) return next
  const readElsewhere = previous.unread && !next.unread
  return {
    ...next,
    unreadReplies: readElsewhere ? 0 : previous.unreadReplies,
    readThrough: previous.readThrough,
  }
}

function isChild(record: SessionRecord): record is ChildRecord {
  return record.parentKey !== null
}

/** A spawned Worker. A parent key alone is not enough: group chats can carry one too. */
export function isWorkerSessionKey(sessionKey: string): boolean {
  return sessionKey.split(':').includes('subagent')
}

export function findSession(state: AssistantState, key: string): SessionRecord | undefined {
  return state.sessions.get(key) ?? state.children.get(key)
}

function sameFields<T extends object>(a: T, b: T): boolean {
  return (Object.keys(b) as (keyof T)[]).every((field) => a[field] === b[field])
}

function changeSession(state: AssistantState, change: SessionChange): AssistantState {
  const existing = findSession(state, change.key)
  if (change.kind === 'removed') return existing ? withoutSession(state, change.key) : state
  if (!existing) {
    return change.agentId
      ? withSession(state, sessionRecord(change.key, change.agentId, change.fields))
      : state
  }
  const merged = keepReading({ ...existing, ...change.fields }, existing)
  return sameFields(existing, merged) ? state : withSession(state, merged)
}

function withChildren(
  children: ReadonlyMap<string, ChildRecord>,
  records: readonly ChildRecord[],
): ReadonlyMap<string, ChildRecord> {
  const next = new Map(children)
  for (const record of records) next.set(record.key, record)
  return next
}

function withSession(state: AssistantState, record: SessionRecord): AssistantState {
  if (!isChild(record)) {
    return { ...state, sessions: new Map(state.sessions).set(record.key, record) }
  }
  const children = withChildren(state.children, [record])
  return state.sessions.has(record.key)
    ? { ...withoutSession(state, record.key), children }
    : { ...state, children }
}

function withoutSession(state: AssistantState, key: string): AssistantState {
  const sessions = new Map(state.sessions)
  if (sessions.delete(key)) return { ...state, sessions }
  const children = new Map(state.children)
  return children.delete(key) ? { ...state, children } : state
}

// Child frames can arrive before the sessions.changed frame that announces the child.
function registerChild(
  state: AssistantState,
  sessionKey: string,
  parentKey: string | null,
  agentId: string | null,
): AssistantState {
  if (!parentKey || findSession(state, sessionKey)) return state
  const owner = agentId ?? agentIdFromKey(sessionKey) ?? ''
  return withSession(state, sessionRecord(sessionKey, owner, { parentKey }))
}

function newRun(
  state: AssistantState,
  runId: string,
  sessionKey: string,
  agentId: string | null,
  at: number,
): RunRecord {
  return {
    run: {
      runId,
      sessionKey,
      agentId:
        agentId ?? findSession(state, sessionKey)?.agentId ?? agentIdFromKey(sessionKey) ?? '',
      state: 'running',
      startedAt: at,
      endedAt: null,
      progress: null,
      draft: '',
      error: null,
      steps: [],
    },
    reply: { lastSeq: -1, message: undefined, text: '' },
    phase: null,
    model: null,
  }
}

function withRun(state: AssistantState, record: RunRecord): AssistantState {
  const runs = new Map(state.runs).set(record.run.runId, record)
  if (record.run.state !== 'running') {
    const finished = [...runs.values()]
      .filter(({ run }) => run.state !== 'running')
      .sort((a, b) => (b.run.endedAt ?? 0) - (a.run.endedAt ?? 0))
    for (const stale of finished.slice(FINISHED_RUNS_KEPT)) runs.delete(stale.run.runId)
  }
  return { ...state, runs }
}

function updateRun(
  record: RunRecord,
  run: Partial<Run>,
  phase: string | null = record.phase,
): RunRecord {
  const next = { ...record.run, ...run }
  const running = next.steps.findLast((step) => step.status === 'running')
  const progress = next.state === 'running' ? (running?.title ?? phase) : null
  return { ...record, phase, run: { ...next, progress } }
}

function endRun(record: RunRecord, end: RunEnd, at: number, model?: string | null): RunRecord {
  const status: StepStatus = end.outcome === 'done' ? 'done' : 'error'
  const steps = record.run.steps.map((step) =>
    step.status === 'running' ? { ...step, status, endedAt: at } : step,
  )
  return updateRun(
    record,
    {
      state: end.outcome,
      error: end.error,
      ...(end.outcome === 'error' ? { failedModel: model ?? record.model } : {}),
      draft: end.reply ?? record.run.draft,
      endedAt: at,
      steps,
    },
    null,
  )
}

function upsertStep(steps: RunStep[], update: StepUpdate, at: number): RunStep[] {
  const index = steps.findIndex((step) => step.id === update.id)
  const existing = steps[index]
  const tool = update.tool ?? existing?.tool ?? 'tool'
  const status = update.status ?? existing?.status ?? 'running'
  const step: RunStep = {
    id: update.id,
    tool,
    title: update.title ?? existing?.title ?? tool,
    status,
    startedAt: existing?.startedAt ?? at,
    endedAt: status === 'running' ? null : (existing?.endedAt ?? at),
    input: update.input ?? existing?.input ?? null,
    output: update.output ?? existing?.output ?? null,
  }
  if (!existing) return [...steps, step]
  return sameFields(existing, step) ? steps : steps.with(index, step)
}

function advanceRun(record: RunRecord, emit: ReplyEvent, at: number): RunRecord {
  switch (emit.type) {
    case 'status':
      return updateRun(record, {}, emit.phase.replaceAll('_', ' '))
    case 'text':
      // The Gateway clears the stream with an empty replace right before the final message.
      // Silent control tokens (NO_REPLY, …) are not draft text the user should see.
      if (emit.text === '') return record
      if (isSilentAssistantText(emit.text)) return updateRun(record, { draft: '' }, null)
      return updateRun(record, { draft: emit.text }, null)
    case 'final':
      return endRun(
        record,
        {
          outcome: 'done',
          error: null,
          reply: emit.text && !isSilentAssistantText(emit.text) ? emit.text : null,
        },
        at,
      )
    case 'error':
      return endRun(record, { outcome: 'error', error: emit.message, reply: null }, at)
    case 'aborted':
      return endRun(record, { outcome: 'aborted', error: null, reply: null }, at)
  }
}

function applyChat(state: AssistantState, event: ChatEvent, at: number): AssistantState {
  const agentId = event.agentId ?? null
  const base = registerChild(state, event.sessionKey, event.spawnedBy ?? null, agentId)
  const existing = base.runs.get(event.runId)
  const record = existing ?? newRun(base, event.runId, event.sessionKey, agentId, at)
  if (record.run.state !== 'running') return base
  const { state: reply, emit } = reduceReply(record.reply, event)
  if (!emit) return existing ? base : withRun(base, record)
  const failure = emit.type === 'final' ? failedFinal(event, emit.text) : null
  if (failure) {
    const end = { outcome: 'error' as const, error: failure.error, reply: null }
    return withRun(base, endRun({ ...record, reply }, end, at, failure.model))
  }
  return withRun(base, advanceRun({ ...record, reply }, emit, at))
}

/**
 * A `final` whose model call failed (`stopReason: "error"`) and left no visible text. The
 * Gateway reports it as a finished turn, which would otherwise end the run in silence.
 */
function failedFinal(event: ChatEvent, text: string): RunFailure | null {
  if (event.state !== 'final' || (text.trim() !== '' && !isSilentAssistantText(text))) return null
  const message = isRecord(event.message) ? event.message : {}
  const stopReason = event.stopReason ?? message.stopReason
  if (stopReason !== 'error') return null
  return readFailure({ ...message, stopReason }) ?? null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function applySignal(record: RunRecord, signal: AgentSignal, at: number): RunRecord {
  switch (signal.kind) {
    case 'step': {
      const steps = upsertStep(record.run.steps, signal.step, at)
      return steps === record.run.steps ? record : updateRun(record, { steps })
    }
    case 'model':
      return signal.model === record.model ? record : { ...record, model: signal.model }
    case 'end':
      return endRun(record, signal.end, at)
  }
}

function applyAgent(state: AssistantState, frame: AgentFrame, at: number): AssistantState {
  const base = registerChild(state, frame.sessionKey, frame.parentKey, frame.agentId)
  const existing = base.runs.get(frame.runId)
  const record = existing ?? newRun(base, frame.runId, frame.sessionKey, frame.agentId, at)
  const next =
    frame.signal && record.run.state === 'running' ? applySignal(record, frame.signal, at) : record
  return next === existing ? base : withRun(base, next)
}

const STATUS_PRIORITY: readonly AgentStatus[] = [
  'waiting',
  'blocked',
  'working',
  'thinking',
  'done',
  'idle',
]

function sessionStatus(record: SessionRecord, busy: boolean): AgentStatus {
  if (record.attention === 'needs-user') return 'waiting'
  if (record.attention === 'error') return 'blocked'
  if (record.outcome === 'error' && record.unread) return 'blocked'
  if (record.running) return busy ? 'working' : 'thinking'
  if (record.outcome === 'done') return 'done'
  return 'idle'
}

function agentBusy(state: AssistantState, agentId: string): boolean {
  for (const { run } of state.runs.values()) {
    if (run.agentId !== agentId || run.state !== 'running') continue
    if (run.progress || run.steps.some((step) => step.status === 'running')) return true
  }
  return false
}

function agentActivity(state: AssistantState, agentId: string): string | null {
  let latest: Run | null = null
  for (const { run } of state.runs.values()) {
    if (run.agentId !== agentId || run.state !== 'running') continue
    if (!latest || run.startedAt >= latest.startedAt) latest = run
  }
  return latest?.progress ?? null
}

export function sessionTitle(record: SessionRecord): string {
  return record.title ?? (record.key.split(':').slice(2).join(':') || record.key)
}

/**
 * A routine session counts only the visible replies Maru saw land, so a quiet run that the
 * Gateway still flags unread adds nothing.
 */
function unreadCount(record: SessionRecord): number {
  if (!record.unread) return 0
  return isBriefingSession(record.key) ? record.unreadReplies : Math.max(1, record.unreadReplies)
}

function toSession(record: SessionRecord): Session {
  return {
    key: record.key,
    agentId: record.agentId,
    title: sessionTitle(record),
    preview: record.preview,
    updatedAt: record.updatedAt,
    unread: record.unread,
    unreadCount: unreadCount(record),
    readThrough: record.readThrough,
    running: record.running,
    briefing: isBriefingSession(record.key),
  }
}

export function toIndex(state: AssistantState): AssistantIndex {
  const records = [...state.sessions.values()]
  const agents = [...state.agents.values()].map((profile): Agent => {
    const own = records.filter((record) => record.agentId === profile.id)
    const busy = agentBusy(state, profile.id)
    const statuses = new Set(own.map((record) => sessionStatus(record, busy)))
    return {
      ...profile,
      status: STATUS_PRIORITY.find((status) => statuses.has(status)) ?? 'idle',
      unread: own.reduce((sum, record) => sum + unreadCount(record), 0),
      activity: agentActivity(state, profile.id),
    }
  })
  return {
    connection: state.connection,
    agents,
    sessions: records.map(toSession).sort((a, b) => b.updatedAt - a.updatedAt),
    routines: [...state.routines],
  }
}

/** Unread replies across every chat the roster can show, for the Dock badge. */
export function unreadTotal(index: AssistantIndex): number {
  return index.sessions
    .filter((session) => !isHistoricalMaruChat(session.key))
    .reduce((sum, session) => sum + session.unreadCount, 0)
}

/**
 * The conversation that shows a session's replies: a Worker's parent chat, a routine
 * session's bot main chat, or the session itself.
 */
export function chatKey(state: AssistantState, sessionKey: string): string {
  const child = state.children.get(sessionKey)
  if (child && isWorkerSessionKey(child.key)) return child.parentKey
  if (!isBriefingSession(sessionKey)) return sessionKey
  const agentId = state.sessions.get(sessionKey)?.agentId ?? agentIdFromKey(sessionKey)
  return agentId ? mainSessionKey(agentId) : sessionKey
}

export function recentRuns(state: AssistantState): Run[] {
  return [...state.runs.values()].map(({ run }) => run).sort((a, b) => b.startedAt - a.startedAt)
}

function latestRun(state: AssistantState, sessionKey: string): RunRecord | undefined {
  let latest: RunRecord | undefined
  for (const record of state.runs.values()) {
    if (record.run.sessionKey !== sessionKey) continue
    if (!latest || record.run.startedAt >= latest.run.startedAt) latest = record
  }
  return latest
}

// The Gateway row owns lifecycle and times, because a child's first frame can lag its start by
// seconds. The run we saw adds activity and model, and stands in for a row we have not received.
function subagentOf(state: AssistantState, sessionKey: string): Subagent | null {
  const record = state.children.get(sessionKey)
  if (!record || !isWorkerSessionKey(sessionKey)) return null
  const latest = latestRun(state, sessionKey)
  const run = latest?.run
  const runState = record.running ? 'running' : (record.outcome ?? run?.state ?? 'done')
  return {
    sessionKey,
    parentSessionKey: record.parentKey,
    label: sessionTitle(record),
    model: latest?.model ?? record.model,
    activity: runState === 'running' ? (run?.progress ?? null) : null,
    state: runState,
    startedAt: record.startedAt ?? run?.startedAt ?? record.updatedAt,
    endedAt: runState === 'running' ? null : (record.endedAt ?? run?.endedAt ?? record.updatedAt),
  }
}

export function subagents(state: AssistantState): Subagent[] {
  const newestFirst = [...state.children.keys()]
    .flatMap((key) => subagentOf(state, key) ?? [])
    .sort((a, b) => b.startedAt - a.startedAt)
  const perParent = new Map<string, number>()
  const kept = newestFirst.filter((subagent) => {
    const count = (perParent.get(subagent.parentSessionKey) ?? 0) + 1
    perParent.set(subagent.parentSessionKey, count)
    return count <= SUBAGENTS_PER_PARENT
  })
  return kept.reverse()
}

export function changedSubagents(prev: AssistantState, next: AssistantState): Subagent[] {
  if (prev.children === next.children && prev.runs === next.runs) return []
  const keys = new Set<string>()
  for (const [key, record] of next.children) if (prev.children.get(key) !== record) keys.add(key)
  for (const [runId, record] of next.runs) {
    if (prev.runs.get(runId) !== record) keys.add(record.run.sessionKey)
  }
  return [...keys].flatMap((key) => {
    const after = subagentOf(next, key)
    const before = subagentOf(prev, key)
    return after && !(before && sameFields(before, after)) ? [after] : []
  })
}
