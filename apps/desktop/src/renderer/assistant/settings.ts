import { isPermissionMode, NO_OVERRIDES, type SessionSettings } from '../../shared/session-settings'

export type ThemePreference = 'system' | 'light' | 'dark'

export type Appearance = { theme: ThemePreference; accent: string }

export const ACCENTS = [
  { name: 'Blue', value: '#4c8dff' },
  { name: 'Neutral', value: '#a1a1a1' },
  { name: 'Violet', value: '#9b7bff' },
  { name: 'Green', value: '#3fbf7f' },
  { name: 'Amber', value: '#e9a23b' },
  { name: 'Rose', value: '#f06292' },
] as const

const DEFAULT_APPEARANCE: Appearance = { theme: 'system', accent: ACCENTS[0].value }

const STORAGE_KEY = 'maru.appearance'
const HEX = /^#[0-9a-f]{6}$/i
const DARK_QUERY = '(prefers-color-scheme: dark)'

export function isHexColor(value: string): boolean {
  return HEX.test(value)
}

function parseAppearance(raw: string | null): Appearance {
  if (!raw) return DEFAULT_APPEARANCE
  const value: unknown = JSON.parse(raw)
  if (typeof value !== 'object' || value === null) return DEFAULT_APPEARANCE
  const { theme, accent } = value as Record<string, unknown>
  return {
    theme: theme === 'light' || theme === 'dark' || theme === 'system' ? theme : 'system',
    accent: typeof accent === 'string' && isHexColor(accent) ? accent : DEFAULT_APPEARANCE.accent,
  }
}

function loadAppearance(): Appearance {
  try {
    return parseAppearance(window.localStorage.getItem(STORAGE_KEY))
  } catch {
    return DEFAULT_APPEARANCE
  }
}

function saveAppearance(appearance: Appearance): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(appearance))
  } catch {
    // Storage can be unavailable (private mode, quota); the choice still applies for this session.
  }
}

function prefersDark(): boolean {
  return window.matchMedia?.(DARK_QUERY).matches ?? true
}

function contrastOn(hex: string): string {
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
  return luminance > 0.4 ? 'var(--ink-dark)' : 'var(--ink-light)'
}

function apply(appearance: Appearance): void {
  const root = document.documentElement
  const theme =
    appearance.theme === 'system' ? (prefersDark() ? 'dark' : 'light') : appearance.theme
  root.dataset['theme'] = theme
  root.style.setProperty('--accent', appearance.accent)
  root.style.setProperty('--on-accent', contrastOn(appearance.accent))
}

let current: Appearance | null = null
const listeners = new Set<() => void>()

export const appearanceStore = {
  get(): Appearance {
    current ??= loadAppearance()
    return current
  },
  set(next: Appearance): void {
    current = next
    saveAppearance(next)
    apply(next)
    for (const listener of listeners) listener()
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  start(): () => void {
    apply(appearanceStore.get())
    const query = window.matchMedia?.(DARK_QUERY)
    const onChange = () => apply(appearanceStore.get())
    query?.addEventListener('change', onChange)
    return () => query?.removeEventListener('change', onChange)
  },
}

const CHAT_DEFAULTS_KEY = 'maru.chatDefaults'

function loadChatDefaults(): SessionSettings {
  try {
    const raw = window.localStorage.getItem(CHAT_DEFAULTS_KEY)
    const value: unknown = raw ? JSON.parse(raw) : null
    if (typeof value !== 'object' || value === null) return NO_OVERRIDES
    const { model, thinkingLevel, permissionMode } = value as Record<string, unknown>
    return {
      model: typeof model === 'string' ? model : null,
      thinkingLevel: typeof thinkingLevel === 'string' ? thinkingLevel : null,
      permissionMode: isPermissionMode(permissionMode) ? permissionMode : null,
    }
  } catch {
    return NO_OVERRIDES
  }
}

let chatDefaults: SessionSettings | null = null
const chatDefaultsListeners = new Set<() => void>()

/** What a new chat starts with. Null fields follow the agent's own default on the Gateway. */
export const chatDefaultsStore = {
  get(): SessionSettings {
    chatDefaults ??= loadChatDefaults()
    return chatDefaults
  },
  set(next: SessionSettings): void {
    chatDefaults = next
    try {
      window.localStorage.setItem(CHAT_DEFAULTS_KEY, JSON.stringify(next))
    } catch {
      // Storage can be unavailable; the choice still applies until the app closes.
    }
    for (const listener of chatDefaultsListeners) listener()
  },
  subscribe(listener: () => void): () => void {
    chatDefaultsListeners.add(listener)
    return () => chatDefaultsListeners.delete(listener)
  },
}
