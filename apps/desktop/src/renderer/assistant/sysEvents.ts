import type { Message, MessageProvenance } from '../../shared/assistant'
import { readDirectGroupMarker, readDirectGroupName } from '../../shared/groupRouting'
import { isGroupSessionKey, parseGroupSessionKey } from '../../shared/groups'
import { hasInternalWakeTextMarker, isSchedulerProvenance } from '../../shared/sessionPreview'

export { isSchedulerProvenance }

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

export type SystemEventKind =
  | 'background-task'
  | 'routine'
  | 'routine-lifecycle'
  | 'settings'
  | 'inter-session'
  | 'group-message'
  | 'subagent'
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
  /** Group id / slug for a group-originated opener in a bot's 1:1 chat. */
  groupId?: string
  /** Explicit group display name carried on the message (`groupName` / `fromGroup.name`). */
  groupName?: string
  actions?: readonly SystemEventAction[]
  speakUpCase?: MemorySpeakUpCase
}

export type DirectGroupOrigin = {
  groupId?: string
  /** Explicit name from a structured `groupName` / `fromGroup.name` field. */
  groupName?: string
  /** Name used in `from group <name>` when no local group lookup resolves `groupId`. */
  fallbackName: string
}

/**
 * Reads a direct group opener's group origin for a bot's 1:1 chat: prefers a
 * structured `groupName` / `fromGroup` field when present, otherwise reads the
 * `[Maru group direct: …]` marker via {@link readDirectGroupMarker}.
 */
export function readDirectGroupOrigin(
  message: Pick<Message, 'text' | 'fromGroup' | 'groupName'>,
): DirectGroupOrigin | null {
  const explicitName = typeof message.groupName === 'string' ? message.groupName.trim() : ''
  let fieldId: string | undefined
  let fieldName: string | undefined
  if (typeof message.fromGroup === 'string') {
    const trimmed = message.fromGroup.trim()
    if (trimmed) fieldId = trimmed
  } else if (message.fromGroup && typeof message.fromGroup === 'object') {
    fieldId = message.fromGroup.id?.trim() || undefined
    fieldName = message.fromGroup.name?.trim() || undefined
  }
  const marker = readDirectGroupMarker(message.text)
  const groupId = fieldId ?? marker?.slug
  const groupName = explicitName || fieldName || undefined
  if (!groupId && !groupName) return null
  const preambleName = marker ? readDirectGroupName(message.text) : null
  const fallbackName = groupName ?? preambleName ?? groupId ?? 'team'
  return {
    ...(groupId ? { groupId } : {}),
    ...(groupName ? { groupName } : {}),
    fallbackName,
  }
}

/**
 * True when a user turn came from the scheduler or heartbeat.
 * Prefer transcript provenance; fall back to known wake markers such as `[cron:…]`.
 */
export function isSchedulerUserTurn(message: Message): boolean {
  if (message.role !== 'user') return false
  if (message.display === false) return true
  if (isSchedulerProvenance(message.provenance)) return true
  return hasInternalWakeTextMarker(message.text)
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
      const slug = parseGroupSessionKey(sourceSessionKey)?.slug ?? 'team'
      return event('group-message', `from team ${slug}`, message, {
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

export function readSystemEvent(message: Message): SystemEvent | null {
  if (message.role !== 'user') return null

  const directGroup = readDirectGroupOrigin(message)
  if (directGroup) {
    return event('group-message', `from team ${directGroup.fallbackName}`, message, {
      ...(directGroup.groupId ? { groupId: directGroup.groupId } : {}),
      ...(directGroup.groupName ? { groupName: directGroup.groupName } : {}),
    })
  }

  if (message.provenance?.kind === 'external_user') return null

  const fromMeta = fromProvenance(message)
  if (fromMeta) return fromMeta

  return message.display === false ? event('internal', 'System notice', message) : null
}

export function systemEventIcon(
  kind: SystemEventKind,
): 'bolt' | 'clock' | 'chat' | 'subagents' | 'alert' | 'file' {
  switch (kind) {
    case 'background-task':
      return 'bolt'
    case 'routine':
    case 'routine-lifecycle':
      return 'clock'
    case 'settings':
      return 'alert'
    case 'inter-session':
    case 'group-message':
      return 'chat'
    case 'subagent':
      return 'subagents'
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
