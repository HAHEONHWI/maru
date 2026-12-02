import type { RunFailure } from '../../shared/assistant'
import { formatDateTime, t } from '../i18n'

const LIMIT = /^Claude usage limit reached(?:, resets at (\S+))?$/

function resetTime(at: number, now: number | null): string {
  const sameDay = now !== null && new Date(at).toDateString() === new Date(now).toDateString()
  return formatDateTime(
    at,
    sameDay
      ? { hour: 'numeric', minute: '2-digit' }
      : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' },
  )
}

export function usageLimitText(
  error: string | null | undefined,
  now: number | null = null,
): string | null {
  if (!error) return null
  const match = LIMIT.exec(error.trim())
  if (!match) return null
  const at = match[1] ? Date.parse(match[1]) : Number.NaN
  if (!Number.isFinite(at)) return t('chat.runError.usageLimit')
  return t('chat.runError.usageLimitResets', { time: resetTime(at, now) })
}

export function usageLimitTitle(failure: RunFailure): string | null {
  const failed = (failure.attempts ?? []).filter((attempt) => attempt.outcome !== 'answered')
  const errors = failed.length > 0 ? failed.map((attempt) => attempt.error) : [failure.error]
  const texts = errors.map(usageLimitText)
  const first = texts[0]
  return first && texts.every((text) => text !== null) ? first : null
}
