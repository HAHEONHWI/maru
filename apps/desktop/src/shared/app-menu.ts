/**
 * Application menu actions for workspace tabs (issue #191).
 * Main registers accelerators so a focused webview cannot swallow them.
 */

export const APP_MENU_CHANNELS = {
  action: 'app-menu:action',
} as const

export type AppMenuAction = 'new-tab' | 'close-tab'

export type AppMenuApi = {
  onAction(listener: (action: AppMenuAction) => void): () => void
}

export function parseAppMenuAction(raw: unknown): AppMenuAction | null {
  if (raw === 'new-tab' || raw === 'close-tab') return raw
  return null
}
