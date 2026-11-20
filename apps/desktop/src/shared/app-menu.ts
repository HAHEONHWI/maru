/**
 * Application menu actions for workspace tabs (issue #191).
 * Main registers accelerators so a focused webview cannot swallow them.
 */

export const APP_MENU_CHANNELS = {
  action: 'app-menu:action',
} as const

export type AppMenuAction = 'new-tab' | 'close-tab' | 'next-tab' | 'previous-tab' | 'settings'

export type AppMenuApi = {
  onAction(listener: (action: AppMenuAction) => void): () => void
}

export function parseAppMenuAction(raw: unknown): AppMenuAction | null {
  if (
    raw === 'new-tab' ||
    raw === 'close-tab' ||
    raw === 'next-tab' ||
    raw === 'previous-tab' ||
    raw === 'settings'
  ) {
    return raw
  }
  return null
}
