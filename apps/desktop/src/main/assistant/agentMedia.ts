import type { AttachmentInfo } from '../../shared/assistant'
import { assistantMediaPath } from '../../shared/local-files'

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  heic: 'image/heic',
  avif: 'image/avif',
  bmp: 'image/bmp',
  pdf: 'application/pdf',
}

/**
 * The attachment for a file an agent names by path, `media://` ref, or URL. Paths
 * name files on the Gateway host, so they load through the Gateway's assistant-media
 * route, which resolves relative and `~/` paths against the session's workspace.
 */
export function agentMediaAttachment(source: string, sessionKey: string | null): AttachmentInfo {
  const remote = /^(https?:|data:)/i.test(source)
  const name = (remote ? urlFileName(source) : source.split(/[\\/]/).at(-1)) || 'file'
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''
  return {
    name,
    mimeType: MIME_BY_EXT[ext] ?? 'application/octet-stream',
    size: 0,
    ...(remote ? { url: source } : { ref: assistantMediaPath(source, sessionKey) }),
  }
}

function urlFileName(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? '')
  } catch {
    return ''
  }
}

const DIRECTIVE = /^ {0,3}MEDIA:\s*(.*?)\s*$/
const FENCE = /^ {0,3}(`{3,}|~{3,})/

function directiveSource(line: string): string | null {
  const value = DIRECTIVE.exec(line)?.[1]
  if (!value) return null
  return /^"(.+)"$/.exec(value)?.[1] ?? value
}

/**
 * Moves OpenClaw `MEDIA:` directive lines out of assistant text into attachments.
 * Like OpenClaw, only a standalone line counts: up to three leading spaces, outside
 * fenced code; deeper indentation is a code block. A double-quoted value keeps its
 * punctuation.
 */
export function takeMediaDirectives(
  text: string,
  sessionKey: string | null,
): { text: string; attachments: AttachmentInfo[] } {
  const kept: string[] = []
  const attachments: AttachmentInfo[] = []
  let fence: string | null = null
  for (const line of text.split('\n')) {
    const marker = FENCE.exec(line)?.[1]
    if (marker) {
      if (!fence) fence = marker
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null
    }
    const source = fence || marker ? null : directiveSource(line)
    if (source) attachments.push(agentMediaAttachment(source, sessionKey))
    else kept.push(line)
  }
  return attachments.length > 0
    ? { text: kept.join('\n').trim(), attachments }
    : { text, attachments }
}

/**
 * The files a `message(action=send)` call attaches: `media`, `mediaUrl`, `mediaUrls`,
 * or `attachments[].media` (OpenClaw rich output protocol).
 */
export function readMessageToolMedia(args: unknown, sessionKey: string | null): AttachmentInfo[] {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return []
  const record = args as Record<string, unknown>
  const listed = Array.isArray(record.attachments) ? record.attachments : []
  const sources = [
    record.media,
    record.mediaUrl,
    ...(Array.isArray(record.mediaUrls) ? record.mediaUrls : []),
    ...listed.map((item: unknown) =>
      typeof item === 'object' && item !== null ? (item as Record<string, unknown>).media : item,
    ),
  ]
  return sources.flatMap((source) =>
    typeof source === 'string' && source.trim()
      ? [agentMediaAttachment(source.trim(), sessionKey)]
      : [],
  )
}
