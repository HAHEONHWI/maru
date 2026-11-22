import type { NotificationSettings } from '../../shared/notifications'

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
