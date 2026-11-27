import {
  DEFAULT_LANGUAGE,
  localeTag,
  type Catalog,
  type Language,
  type Messages,
  createTranslator,
} from './core'

let current: Language = DEFAULT_LANGUAGE
let preferred: readonly string[] = []
const listeners = new Set<() => void>()

export function currentLanguage(): Language {
  return current
}

export function setCurrentLanguage(language: Language, systemLanguages?: readonly string[]): void {
  if (systemLanguages) preferred = systemLanguages
  if (language === current) return
  current = language
  for (const listener of listeners) listener()
}

export function onLanguageChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function currentLocale(): string {
  return localeTag(current, preferred)
}

export function translatorFor<E extends Messages>(catalog: Catalog<E>) {
  return createTranslator(catalog, currentLanguage)
}

export function formatDateTime(value: Date | number, options?: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(currentLocale(), options).format(value)
}

export function formatNumber(value: number, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(currentLocale(), options).format(value)
}

export function formatList(
  items: readonly string[],
  type: 'conjunction' | 'disjunction' = 'conjunction',
): string {
  return new Intl.ListFormat(currentLocale(), { style: 'long', type }).format(items)
}

export function formatRelativeTime(
  value: number,
  unit: Intl.RelativeTimeFormatUnit,
  numeric: 'always' | 'auto' = 'auto',
): string {
  return new Intl.RelativeTimeFormat(currentLocale(), { numeric }).format(value, unit)
}
