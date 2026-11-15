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
  type Session,
} from '../../shared/assistant'
import {
  agentIdFromKey,
  type AgentFrame,
  type AgentProfile,
  type ChatEvent,
  type SessionChange,
  type SessionRecord,
} from './parse'

type ReplyState = Parameters<typeof reduceReply>[0]

export type RunRecord = { run: Run; reply: ReplyState }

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
    runs.set(runId, {
      ...record,
      run: {
        ...record.run,
        state: session.failed ? 'error' : 'done',
        error: session.failed ? 'Run failed while disconnected' : null,
        progress: null,
        endedAt: event.at,
      },
    })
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
    if (!change.agentId) return state
    return withSession(state, {
      key: change.key,
      agentId: change.agentId,
      title: null,
      preview: '',
      updatedAt: 0,
      unread: false,
      running: false,
      attention: null,
      failed: false,
      ...change.fields,
    })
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
    },
    reply: { lastSeq: -1, message: undefined, text: '' },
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

function advanceRun(run: Run, emit: ReplyEvent, at: number): Run {
  switch (emit.type) {
    case 'status':
      return { ...run, progress: emit.phase.replaceAll('_', ' ') }
    case 'text':
      return { ...run, draft: emit.text, progress: null }
    case 'final':
      return { ...run, state: 'done', draft: emit.text, progress: null, endedAt: at }
    case 'error':
      return { ...run, state: 'error', error: emit.message, progress: null, endedAt: at }
    case 'aborted':
      return { ...run, state: 'aborted', progress: null, endedAt: at }
  }
}

function applyChat(state: AssistantState, event: ChatEvent, at: number): AssistantState {
  const existing = state.runs.get(event.runId)
  const record = existing ?? newRun(state, event.runId, event.sessionKey, event.agentId ?? null, at)
  if (record.run.state !== 'running') return state
  const { state: reply, emit } = reduceReply(record.reply, event)
  if (!emit) return existing ? state : withRun(state, record)
  return withRun(state, { reply, run: advanceRun(record.run, emit, at) })
}

function applyAgent(state: AssistantState, frame: AgentFrame, at: number): AssistantState {
  const existing = state.runs.get(frame.runId)
  const record = existing ?? newRun(state, frame.runId, frame.sessionKey, frame.agentId, at)
  if (record.run.state !== 'running' || !frame.progress || frame.progress === record.run.progress) {
    return existing ? state : withRun(state, record)
  }
  return withRun(state, { ...record, run: { ...record.run, progress: frame.progress } })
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
