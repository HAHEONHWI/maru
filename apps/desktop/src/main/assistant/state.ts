import { reduceReply, type ReplyEvent } from '@chaeyn/maru-openclaw-bridge/core'
import {
  isBriefingSession,
  type Agent,
  type AgentStatus,
  type AssistantIndex,
  type ConnectionState,
  type Message,
  type Routine,
  type Run,
  type RunStep,
  type Session,
  type StepStatus,
} from '../../shared/assistant'
import {
  agentIdFromKey,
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

export type AssistantState = {
  connection: ConnectionState
  agents: ReadonlyMap<string, AgentProfile>
  sessions: ReadonlyMap<string, SessionRecord>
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
  | { type: 'session-changed'; change: SessionChange }
  | { type: 'session-read'; sessionKey: string }
  | { type: 'run-started'; runId: string; sessionKey: string; at: number }
  | { type: 'chat'; event: ChatEvent; at: number }
  | { type: 'agent'; frame: AgentFrame; at: number }

export type Notice = { title: string; body: string; sessionKey: string }

export const initialState: AssistantState = {
  connection: { kind: 'connecting' },
  agents: new Map(),
  sessions: new Map(),
  routines: [],
  runs: new Map(),
}

const FINISHED_RUNS_KEPT = 30
const NOTICE_BODY_CHARS = 120

export function reduce(state: AssistantState, event: AssistantEvent): AssistantState {
  switch (event.type) {
    case 'connection':
      return { ...state, connection: event.connection }
    case 'index-loaded':
      return loadIndex(state, event)
    case 'session-changed':
      return changeSession(state, event.change)
    case 'session-read': {
      const record = state.sessions.get(event.sessionKey)
      return record?.unread ? withSession(state, { ...record, unread: false }) : state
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
  const sessions = new Map(event.sessions.map((record) => [record.key, record]))
  const runs = new Map(state.runs)
  for (const [runId, record] of state.runs) {
    const session = sessions.get(record.run.sessionKey)
    if (record.run.state !== 'running' || !session || session.running) continue
    runs.set(
      runId,
      endRun(
        record,
        session.failed
          ? { outcome: 'error', error: 'Run failed while disconnected', reply: null }
          : { outcome: 'done', error: null, reply: null },
        event.at,
      ),
    )
  }
  return {
    ...state,
    agents: new Map(event.agents.map((agent) => [agent.id, agent])),
    sessions,
    routines: event.routines,
    runs,
  }
}

function changeSession(state: AssistantState, change: SessionChange): AssistantState {
  const existing = state.sessions.get(change.key)
  if (change.kind === 'removed') {
    if (!existing) return state
    const sessions = new Map(state.sessions)
    sessions.delete(change.key)
    return { ...state, sessions }
  }
  if (!existing) {
    return change.agentId
      ? withSession(state, sessionRecord(change.key, change.agentId, change.fields))
      : state
  }
  const merged = { ...existing, ...change.fields }
  const unchanged = (Object.keys(merged) as (keyof SessionRecord)[]).every(
    (field) => merged[field] === existing[field],
  )
  return unchanged ? state : withSession(state, merged)
}

function withSession(state: AssistantState, record: SessionRecord): AssistantState {
  return { ...state, sessions: new Map(state.sessions).set(record.key, record) }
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
        agentId ?? state.sessions.get(sessionKey)?.agentId ?? agentIdFromKey(sessionKey) ?? '',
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

function endRun(record: RunRecord, end: RunEnd, at: number): RunRecord {
  const status: StepStatus = end.outcome === 'done' ? 'done' : 'error'
  const steps = record.run.steps.map((step) =>
    step.status === 'running' ? { ...step, status, endedAt: at } : step,
  )
  return updateRun(
    record,
    {
      state: end.outcome,
      error: end.error,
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
  const fields = Object.keys(step) as (keyof RunStep)[]
  return fields.every((field) => step[field] === existing[field]) ? steps : steps.with(index, step)
}

function advanceRun(record: RunRecord, emit: ReplyEvent, at: number): RunRecord {
  switch (emit.type) {
    case 'status':
      return updateRun(record, {}, emit.phase.replaceAll('_', ' '))
    case 'text':
      // The Gateway clears the stream with an empty replace right before the final message.
      return emit.text === '' ? record : updateRun(record, { draft: emit.text }, null)
    case 'final':
      return endRun(record, { outcome: 'done', error: null, reply: emit.text || null }, at)
    case 'error':
      return endRun(record, { outcome: 'error', error: emit.message, reply: null }, at)
    case 'aborted':
      return endRun(record, { outcome: 'aborted', error: null, reply: null }, at)
  }
}

function applyChat(state: AssistantState, event: ChatEvent, at: number): AssistantState {
  const existing = state.runs.get(event.runId)
  const record = existing ?? newRun(state, event.runId, event.sessionKey, event.agentId ?? null, at)
  if (record.run.state !== 'running') return state
  const { state: reply, emit } = reduceReply(record.reply, event)
  if (!emit) return existing ? state : withRun(state, record)
  return withRun(state, advanceRun({ ...record, reply }, emit, at))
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
  const existing = state.runs.get(frame.runId)
  const record = existing ?? newRun(state, frame.runId, frame.sessionKey, frame.agentId, at)
  const next =
    frame.signal && record.run.state === 'running' ? applySignal(record, frame.signal, at) : record
  return next === existing ? state : withRun(state, next)
}

const STATUS_PRIORITY: readonly AgentStatus[] = ['needs-user', 'error', 'working', 'idle']

function sessionStatus(record: SessionRecord): AgentStatus {
  if (record.attention) return record.attention
  if (record.failed && record.unread) return 'error'
  return record.running ? 'working' : 'idle'
}

function sessionTitle(record: SessionRecord): string {
  return record.title ?? (record.key.split(':').slice(2).join(':') || record.key)
}

function toSession(record: SessionRecord): Session {
  return {
    key: record.key,
    agentId: record.agentId,
    title: sessionTitle(record),
    preview: record.preview,
    updatedAt: record.updatedAt,
    unread: record.unread,
    running: record.running,
    briefing: isBriefingSession(record.key),
  }
}

export function toIndex(state: AssistantState): AssistantIndex {
  const records = [...state.sessions.values()]
  const agents = [...state.agents.values()].map((profile): Agent => {
    const own = records.filter((record) => record.agentId === profile.id)
    const statuses = new Set(own.map(sessionStatus))
    return {
      ...profile,
      status: STATUS_PRIORITY.find((status) => statuses.has(status)) ?? 'idle',
      unread: own.filter((record) => record.unread).length,
    }
  })
  return {
    connection: state.connection,
    agents,
    sessions: records.map(toSession).sort((a, b) => b.updatedAt - a.updatedAt),
    routines: [...state.routines],
  }
}

export function recentRuns(state: AssistantState): Run[] {
  return [...state.runs.values()].map(({ run }) => run).sort((a, b) => b.startedAt - a.startedAt)
}

export function briefingNotice(
  state: AssistantState,
  sessionKey: string,
  message: Message,
  focused: boolean,
): Notice | null {
  if (focused || message.role !== 'assistant' || !isBriefingSession(sessionKey)) return null
  const agentId = state.sessions.get(sessionKey)?.agentId ?? agentIdFromKey(sessionKey)
  const firstLine = message.text.trim().split('\n')[0] ?? ''
  const body =
    firstLine.length > NOTICE_BODY_CHARS
      ? `${firstLine.slice(0, NOTICE_BODY_CHARS - 1)}…`
      : firstLine || message.attachments.map((attachment) => attachment.name).join(', ')
  return {
    title: (agentId ? state.agents.get(agentId)?.name : undefined) ?? agentId ?? 'Maru',
    body,
    sessionKey,
  }
}
