import type { NotificationSettings } from '../../shared/notifications'

export type NoticeKind =
  | 'reply'
  | 'worker-done'
  | 'worker-failed'
  | 'needs-input'
  | 'turn-failed'
  | 'worker'
  | 'approval'
  | 'backup'

export type Notice = {
  kind: NoticeKind
  agentId: string
  title: string
  body: string
  sessionKey: string
}

export type ShownNotice = { title: string; body: string; sessionKey: string; silent: boolean }

const QUIET_BODY: Record<NoticeKind, string> = {
  reply: 'New message',
  'worker-done': 'Worker finished',
  'worker-failed': 'Worker failed',
  'needs-input': 'Needs your input',
  'turn-failed': 'Reply failed',
  worker: 'Worker update',
  approval: 'Needs your approval',
  backup: 'Backup failed',
}

export type NoticeContext = {
  settings: NotificationSettings
  focused: boolean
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
