import type { RunFailure } from '../../shared/assistant'
import { t } from '../i18n'
import { usageLimitTitle } from './usageLimit'

export function runErrorTitle(failure: RunFailure): string {
  const limit = usageLimitTitle(failure)
  if (limit) return limit
  const attempts = failure.attempts ?? []
  if (attempts.length > 1 && attempts.every((attempt) => attempt.outcome !== 'answered')) {
    return t('chat.runError.exhausted')
  }
  return failure.model
    ? t('chat.runError.modelFailed', { model: failure.model })
    : t('chat.runError.failed')
}
