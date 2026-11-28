export const APP_MENU_CHANNELS = {
  action: 'app-menu:action',
} as const

export type AppMenuAction =
  | 'new-tab'
  | 'close-tab'
  | 'reopen-closed-tab'
  | 'next-tab'
  | 'previous-tab'
  | 'settings'
  | 'sign-in-models'
  | 'sign-in-connectors'

export type AppMenuApi = {
  onAction(listener: (action: AppMenuAction) => void): () => void
}

export function parseAppMenuAction(raw: unknown): AppMenuAction | null {
  if (
    raw === 'new-tab' ||
    raw === 'close-tab' ||
    raw === 'reopen-closed-tab' ||
    raw === 'next-tab' ||
    raw === 'previous-tab' ||
    raw === 'settings' ||
    raw === 'sign-in-models' ||
    raw === 'sign-in-connectors'
  ) {
    return raw
  }
  return null
}
