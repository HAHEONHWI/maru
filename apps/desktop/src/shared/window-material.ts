export type WindowMaterial = 'solid' | 'transparent'

export type ResolvedTheme = 'light' | 'dark'

export type WindowLook = { readonly material: WindowMaterial; readonly theme: ResolvedTheme }

export const DEFAULT_WINDOW_LOOK: WindowLook = { material: 'solid', theme: 'dark' }

export const WINDOW_MATERIAL_CHANNEL = 'window:set-material'

export const APP_RELAUNCH_CHANNEL = 'app:relaunch'

export function isWindowMaterial(value: unknown): value is WindowMaterial {
  return value === 'solid' || value === 'transparent'
}

export function isResolvedTheme(value: unknown): value is ResolvedTheme {
  return value === 'light' || value === 'dark'
}
