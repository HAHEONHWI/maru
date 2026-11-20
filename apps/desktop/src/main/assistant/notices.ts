import type { NotificationSettings } from '../../shared/notifications'
import { isSilentAssistantText } from '../../shared/assistant'
import { stripGroupPostPreamble } from '../../shared/groupRouting'
import { agentIdFromKey, type RunOutcome } from './parse'
import {
  chatKey,
  findSession,
  isWorkerSessionKey,
  sessionTitle,
  type AssistantState,
} from './state'

/** How long a finished turn waits for a better body (a final after progress, a late mirror). */
export const NOTICE_SETTLE_MS = 800
/** How long after a notice the same turn's echoes (delivery mirror, row update) stay quiet. */
export const NOTICE_GRACE_MS = 10_000
/** A later turn inside this window replaces a settling notice instead of flushing it. */
export const NOTICE_BURST_MS = 400
const NOTICE_BODY_CHARS = 120

/** What one session's frames say about its turn. */
export type TurnSignal =
  | { type: 'turn-started'; cause?: 'internal' }
  | { type: 'reply'; text: string }
  | { type: 'turn-ended'; outcome: RunOutcome; reply: string | null }
  | { type: 'needs-input' }
  | { type: 'tick' }

/** A finished turn or a request for input, before it is tied to a bot. */
export type TurnNotice = { kind: 'done' | 'error' | 'needs-input'; body: string | null }

export type TurnPhase =
  | { kind: 'idle' }
  | { kind: 'running'; body: string | null; cause?: 'internal' }
  | { kind: 'settling'; notice: TurnNotice; until: number }
  /** `said` is false after a turn ended with nothing to show, so a late reply still counts. */
  | { kind: 'grace'; until: number; said: boolean }

export const IDLE: TurnPhase = { kind: 'idle' }

type Step = { phase: TurnPhase; notices: TurnNotice[] }

/** One session's turn, folded from its signals. At most one notice per turn. */
export function reduceTurn(phase: TurnPhase, signal: TurnSignal, at: number): Step {
  const elapsed = elapse(phase, at)
  const next = apply(elapsed.phase, signal, at)
  return { phase: next.phase, notices: [...elapsed.notices, ...next.notices] }
}

function settle(notice: TurnNotice, at: number): TurnPhase {
  return { kind: 'settling', notice, until: at + NOTICE_SETTLE_MS }
}

function close(phase: Extract<TurnPhase, { kind: 'settling' }>): Step {
  const { notice, until } = phase
  return {
    phase: { kind: 'grace', until: until + NOTICE_GRACE_MS, said: notice.body !== null },
    notices: [notice],
  }
}

function elapse(phase: TurnPhase, at: number): Step {
  if (phase.kind === 'settling' && at >= phase.until) {
    const closed = close(phase)
    return closed.phase.kind === 'grace' && at >= closed.phase.until
      ? { phase: IDLE, notices: closed.notices }
      : closed
  }
  if (phase.kind === 'grace' && at >= phase.until) return { phase: IDLE, notices: [] }
  return { phase, notices: [] }
}

function apply(phase: TurnPhase, signal: TurnSignal, at: number): Step {
  switch (signal.type) {
    case 'tick':
      return { phase, notices: [] }
    case 'turn-started':
      return started(phase, signal.cause, at)
    case 'reply':
      return replied(phase, signal.text, at)
    case 'turn-ended':
      return ended(phase, signal, at)
    case 'needs-input':
      return asked(phase)
  }
}

function runningPhase(cause: 'internal' | undefined): TurnPhase {
  return cause === 'internal'
    ? { kind: 'running', body: null, cause: 'internal' }
    : { kind: 'running', body: null }
}

function started(phase: TurnPhase, cause: 'internal' | undefined, at: number): Step {
  switch (phase.kind) {
    case 'running':
      if (cause === 'internal' && phase.cause !== 'internal') {
        return { phase: { ...phase, cause: 'internal' }, notices: [] }
      }
      return { phase, notices: [] }
    case 'settling': {
      const withinBurst = at - (phase.until - NOTICE_SETTLE_MS) <= NOTICE_BURST_MS
      // An internal turn must not swallow a reply that is already waiting to show.
      if (withinBurst && cause !== 'internal') return { phase: runningPhase(cause), notices: [] }
      return { phase: runningPhase(cause), notices: close(phase).notices }
    }
    case 'idle':
    case 'grace':
      return { phase: runningPhase(cause), notices: [] }
  }
}

/** While a turn runs a reply is only the candidate body; outside a turn it opens a settle. */
function replied(phase: TurnPhase, text: string, at: number): Step {
  switch (phase.kind) {
    case 'running':
      return { phase: { ...phase, body: text }, notices: [] }
    case 'settling':
      return { phase: { ...phase, notice: { ...phase.notice, body: text } }, notices: [] }
    case 'grace':
      if (phase.said) return { phase, notices: [] }
      return { phase: settle({ kind: 'done', body: text }, at), notices: [] }
    case 'idle':
      return { phase: settle({ kind: 'done', body: text }, at), notices: [] }
  }
}

function ended(
  phase: TurnPhase,
  signal: Extract<TurnSignal, { type: 'turn-ended' }>,
  at: number,
): Step {
  const { outcome, reply } = signal
  if (phase.kind === 'running' && phase.cause === 'internal') {
    if (outcome === 'aborted') return { phase: IDLE, notices: [] }
    // Said, so a delivery mirror of this internal turn does not open a new notice.
    return { phase: { kind: 'grace', until: at + NOTICE_GRACE_MS, said: true }, notices: [] }
  }
  if (outcome === 'aborted') {
    return { phase: phase.kind === 'running' ? IDLE : phase, notices: [] }
  }
  switch (phase.kind) {
    case 'running':
      return { phase: settle({ kind: outcome, body: reply ?? phase.body }, at), notices: [] }
    case 'idle':
      return { phase: settle({ kind: outcome, body: reply }, at), notices: [] }
    case 'settling':
      if (reply === null) return { phase, notices: [] }
      return { phase: { ...phase, notice: { ...phase.notice, body: reply } }, notices: [] }
    case 'grace':
      return { phase, notices: [] }
  }
}

function asked(phase: TurnPhase): Step {
  switch (phase.kind) {
    case 'running':
      if (phase.cause === 'internal') return { phase, notices: [] }
      return { phase, notices: [{ kind: 'needs-input', body: phase.body }] }
    case 'idle':
      return { phase, notices: [{ kind: 'needs-input', body: null }] }
    case 'settling':
      return { phase: { ...phase, notice: { ...phase.notice, kind: 'needs-input' } }, notices: [] }
    case 'grace':
      return { phase, notices: [] }
  }
}

export type SessionSignal = { sessionKey: string; signal: TurnSignal }

/** Turn signals in one state change: runs and session rows starting, ending, or asking. */
export function turnSignals(prev: AssistantState, next: AssistantState): SessionSignal[] {
  const signals: SessionSignal[] = []
  if (prev.runs !== next.runs) {
    for (const [runId, { run }] of next.runs) {
      const before = prev.runs.get(runId)?.run
      if (before?.state === run.state) continue
      const { sessionKey } = run
      // A run first seen at its end is still a new turn.
      if (!before || run.state === 'running') {
        signals.push({ sessionKey, signal: { type: 'turn-started' } })
      }
      if (run.state !== 'running') {
        const reply = run.state === 'done' && run.draft ? run.draft : null
        signals.push({ sessionKey, signal: { type: 'turn-ended', outcome: run.state, reply } })
      }
    }
  }
  if (prev.sessions !== next.sessions || prev.children !== next.children) {
    for (const record of [...next.sessions.values(), ...next.children.values()]) {
      const before = findSession(prev, record.key)
      if (before === record) continue
      const sessionKey = record.key
      if (record.running && !before?.running) {
        signals.push({ sessionKey, signal: { type: 'turn-started' } })
      } else if (!record.running && before?.running) {
        const outcome = record.outcome ?? 'done'
        // Without chat frames for this session the row preview is the only text of the reply.
        const reply =
          outcome === 'done' && !hasRun(next, sessionKey) ? record.preview || null : null
        signals.push({ sessionKey, signal: { type: 'turn-ended', outcome, reply } })
      }
      // A row that already asked when it first loaded is not news.
      if (before && record.attention === 'needs-user' && before.attention !== 'needs-user') {
        signals.push({ sessionKey, signal: { type: 'needs-input' } })
      }
    }
  }
  return signals
}

function hasRun(state: AssistantState, sessionKey: string): boolean {
  for (const { run } of state.runs.values()) if (run.sessionKey === sessionKey) return true
  return false
}

export type NoticeKind =
  'reply' | 'worker-done' | 'worker-failed' | 'needs-input' | 'turn-failed' | 'worker' | 'approval'

/** A notice tied to its bot. `sessionKey` is the chat a click opens and that hides it while open. */
export type Notice = {
  kind: NoticeKind
  agentId: string
  title: string
  body: string
  sessionKey: string
}

/** What the system notification shows. */
export type ShownNotice = { title: string; body: string; sessionKey: string; silent: boolean }

/** The body when previews are off. */
const QUIET_BODY: Record<NoticeKind, string> = {
  reply: 'New message',
  'worker-done': 'Worker finished',
  'worker-failed': 'Worker failed',
  'needs-input': 'Needs your input',
  'turn-failed': 'Reply failed',
  worker: 'Worker update',
  approval: 'Needs your approval',
}

/** A Worker's notice goes to its parent bot and opens the parent chat. */
export function describeNotice(
  state: AssistantState,
  sessionKey: string,
  turn: TurnNotice,
): Notice | null {
  const chat = chatKey(state, sessionKey)
  const agentId = findSession(state, chat)?.agentId ?? agentIdFromKey(chat)
  if (!agentId) return null
  const base = { agentId, title: state.agents.get(agentId)?.name ?? agentId, sessionKey: chat }
  const worker = isWorkerSessionKey(sessionKey) ? state.children.get(sessionKey) : undefined
  if (worker) {
    const label = sessionTitle(worker)
    switch (turn.kind) {
      case 'done':
        return { ...base, kind: 'worker-done', body: `Worker finished: ${label}` }
      case 'error':
        return { ...base, kind: 'worker-failed', body: `Worker failed: ${label}` }
      case 'needs-input':
        return { ...base, kind: 'needs-input', body: `Worker needs your input: ${label}` }
    }
  }
  const visible = turn.body === null ? null : stripGroupPostPreamble(turn.body)
  const line = visible === null || isSilentAssistantText(visible) ? '' : plainFirstLine(visible)
  if (turn.kind === 'needs-input')
    return { ...base, kind: 'needs-input', body: line || QUIET_BODY['needs-input'] }
  return line ? { ...base, kind: 'reply', body: line } : null
}

export type NoticeContext = {
  settings: NotificationSettings
  focused: boolean
  /** The chat open in the window, or null. */
  openKey: string | null
}

export function gateNotice(notice: Notice, context: NoticeContext): ShownNotice | null {
  const { settings, focused, openKey } = context
  if (!settings.enabled) return null
  if (settings.mutedAgents.includes(notice.agentId)) return null
  if (settings.mutedGroups.includes(notice.sessionKey)) return null
  if (focused && openKey === notice.sessionKey) return null
  return {
    title: notice.title,
    body: settings.preview ? notice.body : QUIET_BODY[notice.kind],
    sessionKey: notice.sessionKey,
    silent: !settings.sound,
  }
}

const FENCE = /^\s*(?:```|~~~)/
const RULE = /^\s*(?:[-*_]\s*){3,}$/

function plainLine(line: string): string {
  if (FENCE.test(line) || RULE.test(line)) return ''
  return line
    .replace(/^\s*(?:>\s*)+/, '')
    .replace(/^\s*#{1,6}\s+/, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`+/g, '')
    .replace(/(\*\*|__|~~)(.+?)\1/g, '$2')
    .replace(/(^|[^\w*])[*_](?=\S)(.+?)(?<=\S)[*_](?![\w*])/g, '$1$2')
    .trim()
}

/** The first non-empty line of a Markdown reply as plain text, cut to the notice length. */
export function plainFirstLine(markdown: string): string {
  const line =
    markdown
      .split('\n')
      .map(plainLine)
      .find((candidate) => candidate !== '') ?? ''
  return line.length > NOTICE_BODY_CHARS ? `${line.slice(0, NOTICE_BODY_CHARS - 1)}…` : line
}
