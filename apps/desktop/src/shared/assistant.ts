import type { ConnectionProblem } from './problems'

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024

const BRIEFING_KEY_MARKERS = [':briefing', ':cron:'] as const

export function isBriefingSession(sessionKey: string): boolean {
  return BRIEFING_KEY_MARKERS.some((marker) => sessionKey.includes(marker))
}

export type ConnectionState =
  | { kind: 'connecting' }
  | { kind: 'connected'; serverVersion: string }
  | { kind: 'reconnecting'; retryInMs: number | null; problem: ConnectionProblem }
  | { kind: 'pairing-required'; requestId: string | null; deviceId: string }
  | { kind: 'unavailable'; problem: ConnectionProblem }

export type AgentStatus = 'working' | 'idle' | 'needs-user' | 'error'

export type Agent = {
  id: string
  name: string
  emoji: string | null
  isDefault: boolean
  status: AgentStatus
  unread: number
}

export type Session = {
  key: string
  agentId: string
  title: string
  preview: string
  updatedAt: number
  unread: boolean
  running: boolean
  briefing: boolean
}

export type Routine = {
  id: string
  name: string
  agentId: string | null
  enabled: boolean
  /** Human-readable schedule, e.g. "Weekdays at 8:15 AM". */
  schedule: string
  nextRunAt: number | null
  lastStatus: 'ok' | 'error' | 'skipped' | null
  /** Last or sticky session for this job, when the Gateway reported one. */
  sessionKey: string | null
}

export type RoutineActionResult = { ok: true } | { ok: false; error: string }

export type OpenRoutineResult = { ok: true; sessionKey: string } | { ok: false; error: string }

export type AssistantIndex = {
  connection: ConnectionState
  agents: Agent[]
  sessions: Session[]
  routines: Routine[]
}

export type RunState = 'running' | 'done' | 'error' | 'aborted'

export type StepStatus = 'running' | 'done' | 'error'

export type RunStep = {
  id: string
  tool: string
  title: string
  status: StepStatus
  startedAt: number
  endedAt: number | null
  input: string | null
  output: string | null
}

export type Run = {
  runId: string
  sessionKey: string
  agentId: string
  state: RunState
  startedAt: number
  endedAt: number | null
  progress: string | null
  draft: string
  error: string | null
  steps: RunStep[]
}

export type Subagent = {
  sessionKey: string
  parentSessionKey: string
  label: string
  model: string | null
  activity: string | null
  state: RunState
  startedAt: number
  endedAt: number | null
}

export type AttachmentInfo = {
  name: string
  mimeType: string
  size: number
  /** Browser-loadable preview when the protocol exposes one (`http(s)`, `data:`, `blob:`). */
  url?: string
  /** Non-loadable protocol ref such as `media://…`, kept for chips when no `url` exists. */
  ref?: string
  alt?: string
}

export type ToolCall = { tool: string; title: string; input: string | null; output: string | null }

export type Message = {
  id: string
  role: 'user' | 'assistant' | 'system' | 'tool'
  text: string
  timestamp: number
  attachments: AttachmentInfo[]
  error: boolean
  tool: ToolCall | null
}

export type OutgoingFile = { name: string; mimeType: string; data: Uint8Array }

export type SendInput = { sessionKey: string; text: string; files: OutgoingFile[] }

export type SendResult = { ok: true; runId: string } | { ok: false; error: string }

export type AssistantPush =
  | { type: 'index'; index: AssistantIndex }
  | { type: 'run'; run: Run }
  | { type: 'subagent'; subagent: Subagent }
  | { type: 'message'; sessionKey: string; message: Message }
  | { type: 'backfill'; sessionKey: string; messages: Message[] }
  | { type: 'open-session'; sessionKey: string }

export interface AssistantApi {
  snapshot(): Promise<{ index: AssistantIndex; runs: Run[]; subagents: Subagent[] }>
  openSession(sessionKey: string | null): Promise<Message[]>
  readSession(sessionKey: string): Promise<Message[]>
  send(input: SendInput): Promise<SendResult>
  abort(sessionKey: string): Promise<void>
  setRoutineEnabled(id: string, enabled: boolean): Promise<RoutineActionResult>
  runRoutine(id: string): Promise<RoutineActionResult>
  openRoutineSession(id: string): Promise<OpenRoutineResult>
  subscribe(listener: (push: AssistantPush) => void): () => void
}

export const ASSISTANT_CHANNELS = {
  snapshot: 'assistant:snapshot',
  openSession: 'assistant:open-session',
  readSession: 'assistant:read-session',
  send: 'assistant:send',
  abort: 'assistant:abort',
  setRoutineEnabled: 'assistant:set-routine-enabled',
  runRoutine: 'assistant:run-routine',
  openRoutineSession: 'assistant:open-routine-session',
  push: 'assistant:push',
} as const
