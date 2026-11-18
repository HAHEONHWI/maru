import { useSyncExternalStore } from 'react'
import { isPermissionMode, NO_OVERRIDES, type SessionSettings } from '../../shared/session-settings'
import { isWindowMaterial, type WindowMaterial } from '../../shared/window-material'

export type { WindowMaterial }

export type ThemePreference = 'system' | 'light' | 'dark'

export type Appearance = { theme: ThemePreference; accent: string; material: WindowMaterial }

/** Aside-style profile swatches, in that order. Blue stays the default. */
export const ACCENTS = [
  { name: 'White', value: '#f4f4f5' },
  { name: 'Red', value: '#ff5d5d' },
  { name: 'Orange', value: '#ff9f43' },
  { name: 'Yellow', value: '#f5c14a' },
  { name: 'Green', value: '#3fbf7f' },
  { name: 'Blue', value: '#4c8dff' },
  { name: 'Purple', value: '#9b7bff' },
  { name: 'Pink', value: '#f06292' },
] as const

const DEFAULT_ACCENT = '#4c8dff'

const DEFAULT_APPEARANCE: Appearance = {
  theme: 'system',
  accent: DEFAULT_ACCENT,
  material: 'solid',
}

const STORAGE_KEY = 'maru.appearance'
/** Keys of removed settings. Deleted the first time settings load. */
const RETIRED_KEYS = ['maru.show-test-sessions']
const HEX = /^#[0-9a-f]{6}$/i
const DARK_QUERY = '(prefers-color-scheme: dark)'

export function isHexColor(value: string): boolean {
  return HEX.test(value)
}

function parseAppearance(raw: string | null): Appearance {
  if (!raw) return DEFAULT_APPEARANCE
  const value: unknown = JSON.parse(raw)
  if (typeof value !== 'object' || value === null) return DEFAULT_APPEARANCE
  const { theme, accent, material } = value as Record<string, unknown>
  return {
    theme: theme === 'light' || theme === 'dark' || theme === 'system' ? theme : 'system',
    accent: typeof accent === 'string' && isHexColor(accent) ? accent : DEFAULT_APPEARANCE.accent,
    material: isWindowMaterial(material) ? material : 'solid',
  }
}

function loadAppearance(): Appearance {
  try {
    for (const key of RETIRED_KEYS) window.localStorage.removeItem(key)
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

export function resolveTheme(theme: ThemePreference): 'dark' | 'light' {
  return theme === 'system' ? (prefersDark() ? 'dark' : 'light') : theme
}

export function sidebarSurfaceColor(theme: 'dark' | 'light', accent: string): string {
  const base: [number, number, number] = theme === 'dark' ? [0x16, 0x16, 0x16] : [0xf7, 0xf7, 0xf7]
  if (!isHexColor(accent) || accent.toLowerCase() === '#f4f4f5') {
    return theme === 'dark' ? '#161616' : '#f7f7f7'
  }
  const weight = theme === 'dark' ? 0.08 : 0.06
  const mix = (baseChannel: number, offset: number) => {
    const accentChannel = parseInt(accent.slice(offset, offset + 2), 16)
    const value = Math.round(baseChannel * (1 - weight) + accentChannel * weight)
    return value.toString(16).padStart(2, '0')
  }
  return `#${mix(base[0], 1)}${mix(base[1], 3)}${mix(base[2], 5)}`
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
  const theme = resolveTheme(appearance.theme)
  const ink = contrastOn(appearance.accent)
  const bg = theme === 'dark' ? '#111111' : '#ffffff'
  const bgSidebar = sidebarSurfaceColor(theme, appearance.accent)
  const transparent = appearance.material === 'transparent'
  const chromeBg = transparent ? 'transparent' : bg
  const chromeBar = transparent
    ? theme === 'dark'
      ? 'color-mix(in srgb, var(--bg) 58%, transparent)'
      : 'color-mix(in srgb, var(--bg) 62%, transparent)'
    : bg
  const chromeSidebar = transparent
    ? theme === 'dark'
      ? 'color-mix(in srgb, var(--bg-sidebar) 72%, transparent)'
      : 'color-mix(in srgb, var(--bg-sidebar) 74%, transparent)'
    : bgSidebar
  root.dataset['theme'] = theme
  root.dataset['material'] = appearance.material
  root.dataset['accentInk'] = ink === 'var(--ink-dark)' ? 'dark' : 'light'
  root.style.setProperty('--accent', appearance.accent)
  root.style.setProperty('--on-accent', ink)
  root.style.setProperty('--bg', bg)
  root.style.setProperty('--bg-sidebar', bgSidebar)
  root.style.setProperty('--chrome-bg', chromeBg)
  root.style.setProperty('--chrome-bar', chromeBar)
  root.style.setProperty('--chrome-sidebar', chromeSidebar)
  void window.maru?.setWindowMaterial(appearance.material, theme)
}

let current: Appearance | null = null
let stopThemeWatch: (() => void) | null = null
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
    stopThemeWatch?.()
    const query = window.matchMedia?.(DARK_QUERY)
    const onChange = () => {
      apply(appearanceStore.get())
      for (const listener of listeners) listener()
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY) return
      current = loadAppearance()
      apply(current)
      for (const listener of listeners) listener()
    }
    query?.addEventListener('change', onChange)
    window.addEventListener('storage', onStorage)
    const stop = () => {
      query?.removeEventListener('change', onChange)
      window.removeEventListener('storage', onStorage)
    }
    stopThemeWatch = stop
    return () => {
      stop()
      if (stopThemeWatch === stop) stopThemeWatch = null
    }
  },
}

export function useAppearance(): Appearance {
  return useSyncExternalStore(appearanceStore.subscribe, appearanceStore.get, appearanceStore.get)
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
