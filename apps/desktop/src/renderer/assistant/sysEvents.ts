import type { Message, MessageProvenance } from '../../shared/assistant'
import { isGroupSessionKey, parseGroupSessionKey } from '../../shared/groups'
import { targetFromSessionsSendInput } from './groupPreamble'

/** Provenance `sourceTool` values that mark a scheduler or heartbeat wake. */
const SCHEDULER_SOURCE_TOOLS = new Set([
  'cron',
  'cron_execution',
  'heartbeat',
  'cron_failure_repair',
])

/** Inter-session tools that announce a finished child / harness run. */
const SUBAGENT_COMPLETION_TOOLS = new Set([
  'subagent_announce',
  'subagent_settle',
  'agent_harness_task',
  'agent_harness_completion',
  'image_generate',
  'music_generate',
  'video_generate',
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

const INTER_SESSION_PREFIX = '[Inter-session message]'
const ASYNC_COMMAND_PREFIX = 'An async command you ran earlier has completed'
const EXEC_COMPLETED_RE = /^Exec completed\b/i
const CLI_RESUME_PREFIX = 'OpenClaw resumed this CLI session after prompt content changed.'

export type SystemEventKind =
  | 'background-task'
  | 'routine'
  | 'routine-lifecycle'
  | 'settings'
  | 'handoff'
  | 'inter-session'
  | 'group-message'
  | 'subagent'
  | 'session-resume'
  | 'internal'
  | 'memory-speak-up'

/** Action chip on a speaks-up / system event row (spec 0020). */
export type SystemEventAction = {
  readonly id: string
  readonly label: string
}

export type MemorySpeakUpCase =
  'contradiction' | 'unsaved' | 'budget' | 'cleanup-approval' | 'site-path'

export type SystemEvent = {
  kind: SystemEventKind
  /** One-line summary shown in the thread (never the user's name). */
  label: string
  rawText: string
  sourceAgentId?: string
  sourceSessionKey?: string
  actions?: readonly SystemEventAction[]
  speakUpCase?: MemorySpeakUpCase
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

function agentIdFromSessionKey(sessionKey: string | undefined): string | undefined {
  if (!sessionKey) return undefined
  const [scope, agentId] = sessionKey.split(':')
  return scope === 'agent' && agentId ? agentId : undefined
}

function toolOf(provenance: MessageProvenance | undefined): string {
  return provenance?.sourceTool?.trim().toLowerCase() ?? ''
}

function event(
  kind: SystemEventKind,
  label: string,
  message: Message,
  extra: Partial<SystemEvent> = {},
): SystemEvent {
  return { kind, label, rawText: message.text, ...extra }
}

function fromProvenance(message: Message): SystemEvent | null {
  const provenance = message.provenance
  if (!provenance) return null
  if (provenance.kind === 'external_user') return null

  const tool = toolOf(provenance)
  const sourceSessionKey = provenance.sourceSessionKey
  const sourceAgentId = agentIdFromSessionKey(sourceSessionKey)

  if (provenance.kind === 'inter_session') {
    if (SUBAGENT_COMPLETION_TOOLS.has(tool) || provenance.sourceRole === 'subagent') {
      return event('subagent', 'Subagent finished', message, { sourceSessionKey, sourceAgentId })
    }
    if (sourceSessionKey && isGroupSessionKey(sourceSessionKey)) {
      const slug = parseGroupSessionKey(sourceSessionKey)?.slug ?? 'group'
      return event('group-message', `from group ${slug}`, message, {
        sourceSessionKey,
        sourceAgentId,
      })
    }
    // Inbound sessions_send (and other inter-session prompts) show as Message from <bot>.
    // Outbound "→ handed to" comes from the sessions_send tool row on the sender side.
    const name = sourceAgentId ?? 'another bot'
    return event('inter-session', `Message from ${name}`, message, {
      sourceSessionKey,
      sourceAgentId,
    })
  }

  if (provenance.kind === 'internal_system') {
    if (tool === 'exec') {
      return event('background-task', 'Background task finished', message, {
        sourceSessionKey,
        sourceAgentId,
      })
    }
    if (SCHEDULER_SOURCE_TOOLS.has(tool)) {
      return event('routine', 'Routine ran', message, { sourceSessionKey, sourceAgentId })
    }
    return event('internal', 'System notice', message, { sourceSessionKey, sourceAgentId })
  }

  return null
}

function fromTextMarkers(message: Message): SystemEvent | null {
  const trimmed = message.text.trim()
  if (!trimmed) return null

  if (trimmed.startsWith(INTER_SESSION_PREFIX)) {
    const sessionMatch = /\bsourceSession=([^\s\]]+)/.exec(trimmed)
    const sourceSessionKey = sessionMatch?.[1]
    const sourceAgentId = agentIdFromSessionKey(sourceSessionKey)
    const toolMatch = /\bsourceTool=([^\s\]]+)/.exec(trimmed)
    const tool = toolMatch?.[1]?.toLowerCase() ?? ''
    if (SUBAGENT_COMPLETION_TOOLS.has(tool)) {
      return event('subagent', 'Subagent finished', message, { sourceSessionKey, sourceAgentId })
    }
    if (sourceSessionKey && isGroupSessionKey(sourceSessionKey)) {
      const slug = parseGroupSessionKey(sourceSessionKey)?.slug ?? 'group'
      return event('group-message', `from group ${slug}`, message, {
        sourceSessionKey,
        sourceAgentId,
      })
    }
    const name = sourceAgentId ?? 'another bot'
    return event('inter-session', `Message from ${name}`, message, {
      sourceSessionKey,
      sourceAgentId,
    })
  }

  if (
    trimmed.startsWith(ASYNC_COMMAND_PREFIX) ||
    trimmed.startsWith('[OpenClaw exec completion]') ||
    EXEC_COMPLETED_RE.test(trimmed)
  ) {
    return event('background-task', 'Background task finished', message)
  }

  if (trimmed.startsWith(CLI_RESUME_PREFIX)) {
    return event('session-resume', 'Session resumed', message)
  }

  if (
    CRON_TAG_RE.test(trimmed) ||
    trimmed.startsWith('[OpenClaw heartbeat poll]') ||
    trimmed.startsWith('[OpenClaw cron wake]')
  ) {
    return event('routine', 'Routine ran', message)
  }

  if (trimmed.startsWith('[OpenClaw session event]')) {
    return event('internal', 'System notice', message)
  }

  return null
}

function fromSessionsSendTool(message: Message): SystemEvent | null {
  if (message.role !== 'tool') return null
  const tool = message.tool?.tool?.trim().toLowerCase() ?? ''
  if (tool !== 'sessions_send') return null
  const target = targetFromSessionsSendInput(message.tool?.input) ?? 'another bot'
  return event('handoff', `→ handed to ${target}`, message, { sourceAgentId: target })
}

/**
 * Classifies a host-generated transcript entry as a compact system event.
 * Provenance and `display: false` win; stable text markers are a fallback only.
 * Outbound `sessions_send` tool rows become "→ handed to <bot>".
 * Real user messages (including `external_user`) return null.
 */
export function readSystemEvent(message: Message): SystemEvent | null {
  const handoff = fromSessionsSendTool(message)
  if (handoff) return handoff

  if (message.role !== 'user') return null
  if (message.provenance?.kind === 'external_user') return null

  const fromMeta = fromProvenance(message)
  if (fromMeta) return fromMeta

  if (message.display === false) {
    return event('internal', 'System notice', message)
  }

  return fromTextMarkers(message)
}

export function systemEventIcon(
  kind: SystemEventKind,
): 'bolt' | 'clock' | 'chat' | 'subagents' | 'retry' | 'alert' | 'file' {
  switch (kind) {
    case 'background-task':
      return 'bolt'
    case 'routine':
    case 'routine-lifecycle':
      return 'clock'
    case 'settings':
      return 'alert'
    case 'handoff':
    case 'inter-session':
    case 'group-message':
      return 'chat'
    case 'subagent':
      return 'subagents'
    case 'session-resume':
      return 'retry'
    case 'memory-speak-up':
      return 'file'
    case 'internal':
      return 'alert'
  }
}

export function memorySpeakUpEvent(
  speakUpCase: MemorySpeakUpCase,
  label: string,
  rawText: string,
  actions: readonly SystemEventAction[],
): SystemEvent {
  return {
    kind: 'memory-speak-up',
    label,
    rawText,
    speakUpCase,
    actions,
  }
}
