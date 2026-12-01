import type { SecretOutcome } from './assistant'

export type SecretAnswer =
  | { readonly by: 'save'; readonly message: string; readonly value: string }
  | { readonly by: 'cancel'; readonly message: string }

export type SecretAnswerResult =
  | { readonly ok: true; readonly outcome: SecretOutcome | null }
  | { readonly ok: false; readonly message: string }

export interface SecretsApi {
  answer(answer: SecretAnswer): Promise<SecretAnswerResult>
}

export const SECRETS_CHANNELS = { answer: 'secrets:answer' } as const

export function parseSecretAnswer(raw: unknown): SecretAnswer | null {
  if (raw === null || typeof raw !== 'object') return null
  const { by, message, value } = raw as Record<string, unknown>
  if (typeof message !== 'string' || message === '') return null
  if (by === 'cancel') return { by, message }
  if (by === 'save' && typeof value === 'string' && value !== '') return { by, message, value }
  return null
}
