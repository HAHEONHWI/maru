import { isLanguagePreference, type LanguagePreference } from './core'

export const LANGUAGE_CHANNEL = 'i18n:set-language'

export type LanguageApi = {
  set(preference: LanguagePreference): Promise<void>
}

export function parseLanguagePreference(value: unknown): LanguagePreference | null {
  return isLanguagePreference(value) ? value : null
}
