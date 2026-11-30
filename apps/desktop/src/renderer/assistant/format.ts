import type { RunState } from '../../shared/assistant'
import { calendarDaysAgo, formatStamp } from './timeline'
import { formatDateTime, t, type MessageKey } from '../i18n'

const RUN_STATE_KEYS: Record<RunState, MessageKey> = {
  running: 'chat.runState.running',
  done: 'common.done',
  error: 'chat.briefing.failed',
  aborted: 'chat.work.stopped',
}

export function runStateLabel(state: RunState): string {
  return t(RUN_STATE_KEYS[state])
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
}

export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return t('chat.duration.seconds', { seconds })
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return t('chat.duration.minutes', { minutes, seconds: seconds % 60 })
  return t('chat.duration.hours', { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
}

type Age =
  | { kind: 'now' }
  | { kind: 'minutes'; count: number }
  | { kind: 'hours'; count: number }
  | { kind: 'date'; text: string }

function ageOf(timestamp: number, now: number): Age {
  const minutes = Math.floor((now - timestamp) / 60_000)
  if (minutes < 1) return { kind: 'now' }
  if (minutes < 60) return { kind: 'minutes', count: minutes }
  const days = calendarDaysAgo(timestamp, now)
  if (days === 0) return { kind: 'hours', count: Math.floor(minutes / 60) }
  if (days === 1) return { kind: 'date', text: t('chat.time.yesterday') }
  if (days < 7) return { kind: 'date', text: formatDateTime(timestamp, { weekday: 'short' }) }
  return { kind: 'date', text: formatDateTime(timestamp, { month: 'short', day: 'numeric' }) }
}

export function formatAge(timestamp: number, now: number): string {
  const age = ageOf(timestamp, now)
  if (age.kind === 'now') return t('chat.age.now')
  if (age.kind === 'minutes') return t('chat.age.minutes', { count: age.count })
  if (age.kind === 'hours') return t('chat.age.hours', { count: age.count })
  return age.text
}

export function formatAgo(timestamp: number, now: number): string {
  const age = ageOf(timestamp, now)
  if (age.kind === 'now') return t('common.justNow')
  if (age.kind === 'minutes') return t('chat.ago.minutes', { count: age.count })
  if (age.kind === 'hours') return t('chat.ago.hours', { count: age.count })
  return age.text
}

export function formatNextRun(timestamp: number | null, now: number): string {
  return timestamp === null ? t('chat.time.notScheduled') : formatStamp(timestamp, now)
}

export function formatUsageWindow(
  usedPercent: number,
  resetsAt: number | null,
  now: number,
): string {
  const percent = Math.round(usedPercent)
  return resetsAt === null || resetsAt <= now
    ? t('chat.usage.used', { percent })
    : t('chat.usage.usedResets', { percent, time: formatStamp(resetsAt, now) })
}

export function colorSlot(id: string, count: number): number {
  let hash = 0
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return (hash % count) + 1
}
