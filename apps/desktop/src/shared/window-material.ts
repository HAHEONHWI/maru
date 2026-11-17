/** Solid is an opaque window. Transparent frosts the chrome on macOS. */
export type WindowMaterial = 'solid' | 'transparent'

export type ResolvedTheme = 'light' | 'dark'

export const WINDOW_MATERIAL_CHANNEL = 'window:set-material'

export function isWindowMaterial(value: unknown): value is WindowMaterial {
  return value === 'solid' || value === 'transparent'
}

export function isResolvedTheme(value: unknown): value is ResolvedTheme {
  return value === 'light' || value === 'dark'
}
