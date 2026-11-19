/**
 * Session-row / palette / list snippets for chat and briefing sessions.
 *
 * Gateway `lastMessagePreview` often echoes the latest user turn, including
 * internal scheduler prompts (`[cron:…]`, heartbeat, automation). Maru prefers
 * transcript provenance, then known wake markers, and never shows those prompts
 * in previews or titles. Quiet routine runs show "Nothing new".
 */

import { isSilentAssistantText, type Message, type MessageProvenance } from './assistant'
import { stripGroupPostPreamble } from './groupRouting'

export const NOTHING_NEW_PREVIEW = 'Nothing new'

/** Leading `[cron:<id> <name>]` tag OpenClaw puts on scheduled prompts. */
const CRON_TAG_RE = /^\[cron:([^\s\]]+)(?:\s+([^\]]+))?\]/

const WAKE_MARKERS = [
  '[OpenClaw heartbeat poll]',
  '[OpenClaw cron wake]',
  '[OpenClaw exec completion]',
  '[OpenClaw session event]',
] as const

const SCHEDULER_SOURCE_TOOLS = new Set([
  'cron',
  'cron_execution',
  'heartbeat',
  'cron_failure_repair',
])

const PREVIEW_MAX_CHARS = 160
const PREVIEW_MAX_LINES = 2

/** Provenance-first: internal_system (and scheduler tools) must not feed previews. */
export function isInternalSystemProvenance(provenance: MessageProvenance | undefined): boolean {
  return provenance?.kind === 'internal_system'
}

export function isSchedulerProvenance(provenance: MessageProvenance | undefined): boolean {
  if (!isInternalSystemProvenance(provenance)) return false
  const tool = provenance?.sourceTool?.trim().toLowerCase()
  return !!tool && SCHEDULER_SOURCE_TOOLS.has(tool)
}

/** Text markers for internal wakes when provenance is missing (never English-body only). */
export function hasInternalWakeTextMarker(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  if (CRON_TAG_RE.test(trimmed)) return true
  return WAKE_MARKERS.some((marker) => trimmed === marker || trimmed.startsWith(`${marker}\n`))
}

/**
 * True when a user turn is host/scheduler-generated and must stay out of snippets.
 * Prefer provenance / display:false; fall back to `[cron:…]` and known wake markers.
 */
export function isInternalUserTurn(
  message: Pick<Message, 'role' | 'text' | 'display' | 'provenance'>,
): boolean {
  if (message.role !== 'user') return false
  if (message.display === false) return true
  if (message.provenance?.kind === 'external_user') return false
  if (isInternalSystemProvenance(message.provenance)) return true
  if (message.provenance?.kind === 'inter_session') return true
  return hasInternalWakeTextMarker(message.text)
}

const INTER_SESSION_PREFIX = '[Inter-session message]'
const ASYNC_COMMAND_PREFIX = 'An async command you ran earlier has completed'

/**
 * A turn the user did not ask to see: inter-session relays, system events,
 * heartbeats, and scheduler wakes. Notice-only; previews keep their own filter.
 */
export function isSilentNoticeTrigger(
  message: Pick<Message, 'role' | 'text' | 'display' | 'provenance'>,
): boolean {
  if (message.role === 'system') return true
  if (message.role !== 'user') return false
  if (isInternalUserTurn(message)) return true
  const text = message.text.trimStart()
  return text.startsWith(INTER_SESSION_PREFIX) || text.startsWith(ASYNC_COMMAND_PREFIX)
}

/** Gateway preview/title strings that are clearly internal prompts (no Message object). */
export function isInternalPreviewText(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  if (isSilentAssistantText(trimmed)) return true
  return hasInternalWakeTextMarker(trimmed)
}

/** Strips light Markdown so list snippets stay one plain block. */
export function stripMarkdownForPreview(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/^\s*>\s?/gm, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function clipPreview(text: string): string {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, PREVIEW_MAX_LINES)
  let joined = lines.join('\n')
  if (joined.length > PREVIEW_MAX_CHARS) {
    joined = `${joined.slice(0, PREVIEW_MAX_CHARS - 1)}…`
  }
  return joined
}

/**
 * Sanitizes a Gateway `lastMessagePreview` (or title) string without a transcript.
 * Internal prompts become "Nothing new"; other text is clipped plain text.
 */
export function sanitizeSessionPreviewText(text: string | null | undefined): string {
  if (typeof text !== 'string') return ''
  const trimmed = stripGroupPostPreamble(text).trim()
  if (!trimmed) return ''
  if (isInternalPreviewText(trimmed) || isSilentAssistantText(trimmed)) return NOTHING_NEW_PREVIEW
  return clipPreview(stripMarkdownForPreview(trimmed))
}

/**
 * Latest visible assistant result for session-row snippets.
 * Skips internal/scheduler user turns (provenance first). Includes message-tool
 * mirrors already projected into ordinary assistant messages. Quiet → "Nothing new".
 */
export function sessionPreviewFromMessages(messages: readonly Message[]): string {
  let sawAssistantTurn = false
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (!message) continue
    if (message.role === 'user' && isInternalUserTurn(message)) continue
    if (message.role === 'user') {
      // A human turn with nothing visible after it → empty snippet, not "Nothing new".
      return sawAssistantTurn ? NOTHING_NEW_PREVIEW : ''
    }
    if (message.role !== 'assistant') continue
    sawAssistantTurn = true
    const visible = stripGroupPostPreamble(message.text)
    if (isSilentAssistantText(visible) && message.attachments.length === 0) continue
    if (message.attachments.length > 0 && isSilentAssistantText(visible)) {
      const names = message.attachments.map((attachment) => attachment.name).filter(Boolean)
      if (names.length > 0) return clipPreview(names.join(', '))
      continue
    }
    const plain = clipPreview(stripMarkdownForPreview(visible))
    if (plain) return plain
  }
  return sawAssistantTurn ? NOTHING_NEW_PREVIEW : ''
}
