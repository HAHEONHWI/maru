import type { Message, Run } from '../../shared/assistant'

export type Delivery =
  { state: 'delivered' } | { state: 'sending' } | { state: 'failed'; error: string }

export type TimelineEntry = { message: Message; delivery: Delivery }

export type TimelineItem =
  | { kind: 'day-stamp'; key: string; label: string }
  | { kind: 'new-divider'; key: string }
  | { kind: 'bubble'; key: string; message: Message; delivery: Delivery }
  | { kind: 'system-line'; key: string; message: Message }
  | { kind: 'streaming-run'; key: string; run: Run }

const STAMP_GAP_MS = 30 * 60 * 1000

const DAY_MS = 24 * 60 * 60 * 1000

const timeFormat = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' })
const weekdayFormat = new Intl.DateTimeFormat('en-US', { weekday: 'long' })
const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const dateYearFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
})

function plainSpaces(text: string): string {
  return text.replace(/[\u202f\u00a0]/g, ' ')
}

function startOfDay(timestamp: number): number {
  const date = new Date(timestamp)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

export function formatTime(timestamp: number): string {
  return plainSpaces(timeFormat.format(timestamp))
}

export function calendarDaysAgo(timestamp: number, now: number): number {
  return Math.round((startOfDay(now) - startOfDay(timestamp)) / DAY_MS)
}

export function formatStamp(timestamp: number, now: number): string {
  const time = formatTime(timestamp)
  const daysAgo = calendarDaysAgo(timestamp, now)
  if (daysAgo === 0) return `Today ${time}`
  if (daysAgo === 1) return `Yesterday ${time}`
  if (daysAgo === -1) return `Tomorrow ${time}`
  if (Math.abs(daysAgo) < 7) return `${weekdayFormat.format(timestamp)} ${time}`
  const sameYear = new Date(timestamp).getFullYear() === new Date(now).getFullYear()
  const date = (sameYear ? dateFormat : dateYearFormat).format(timestamp)
  return plainSpaces(`${date}, ${time}`)
}

function needsStamp(previous: Message | undefined, message: Message): boolean {
  if (!previous) return true
  if (message.timestamp - previous.timestamp > STAMP_GAP_MS) return true
  return startOfDay(previous.timestamp) !== startOfDay(message.timestamp)
}

/**
 * Picks the message the NEW divider sits above. With no read mark, the unread
 * part is the agent's reply block after the user's last message.
 */
export function firstUnreadId(messages: Message[], lastReadAt: number | null): string | null {
  let index: number
  if (lastReadAt === null) {
    const lastUser = messages.findLastIndex((message) => message.role === 'user')
    index = lastUser + 1 < messages.length ? lastUser + 1 : -1
  } else {
    index = messages.findIndex(
      (message) => message.role !== 'user' && message.timestamp > lastReadAt,
    )
  }
  return index > 0 ? (messages[index]?.id ?? null) : null
}

export function buildTimeline(input: {
  entries: TimelineEntry[]
  firstUnreadId: string | null
  run: Run | null
  now: number
}): TimelineItem[] {
  const items: TimelineItem[] = []
  let previous: Message | undefined
  for (const { message, delivery } of input.entries) {
    if (message.id === input.firstUnreadId) {
      items.push({ kind: 'new-divider', key: `new-${message.id}` })
    }
    if (needsStamp(previous, message)) {
      items.push({
        kind: 'day-stamp',
        key: `stamp-${message.id}`,
        label: formatStamp(message.timestamp, input.now),
      })
    }
    items.push(
      message.role === 'system'
        ? { kind: 'system-line', key: message.id, message }
        : { kind: 'bubble', key: message.id, message, delivery },
    )
    previous = message
  }
  if (input.run)
    items.push({ kind: 'streaming-run', key: `run-${input.run.runId}`, run: input.run })
  return items
}
