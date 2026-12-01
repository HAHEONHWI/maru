export const WINDOW_FULLSCREEN_CHANNELS = {
  get: 'window-fullscreen:get',
  changed: 'window-fullscreen:changed',
} as const

export type WindowFullscreenApi = {
  get(): Promise<boolean>
  onChange(listener: (fullscreen: boolean) => void): () => void
}
