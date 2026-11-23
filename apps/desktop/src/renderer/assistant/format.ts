import type { AgentStatus, RunState } from '../../shared/assistant'
import { calendarDaysAgo, formatStamp } from './timeline'

export const STATUS_LABELS: Record<AgentStatus, string> = {
  idle: 'Idle',
  thinking: 'Thinking',
  working: 'Working',
  waiting: 'Waiting',
  blocked: 'Blocked',
  done: 'Done',
}

export const RUN_STATE_LABELS: Record<RunState, string> = {
  running: 'Running',
  done: 'Done',
  error: 'Failed',
  aborted: 'Stopped',
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

const weekdayShort = new Intl.DateTimeFormat('en-US', { weekday: 'short' })
const monthDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })

export function formatAge(timestamp: number, now: number): string {
  const minutes = Math.floor((now - timestamp) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  const days = calendarDaysAgo(timestamp, now)
  if (days === 0) return `${Math.floor(minutes / 60)}h`
  if (days === 1) return 'Yesterday'
  if (days < 7) return weekdayShort.format(timestamp)
  return monthDay.format(timestamp)
}

export function formatAgo(timestamp: number, now: number): string {
  const age = formatAge(timestamp, now)
  if (age === 'now') return 'just now'
  return /^\d+[mh]$/.test(age) ? `${age} ago` : age
}

export function formatNextRun(timestamp: number | null, now: number): string {
  return timestamp === null ? 'Not scheduled' : formatStamp(timestamp, now)
}

export function formatUsageWindow(
  usedPercent: number,
  resetsAt: number | null,
  now: number,
): string {
  const used = `${Math.round(usedPercent)}% used`
  return resetsAt === null || resetsAt <= now
    ? used
    : `${used} · resets ${formatStamp(resetsAt, now)}`
}

export function colorSlot(id: string, count: number): number {
  let hash = 0
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return (hash % count) + 1
}
