import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { THEME_SURFACES } from './themeSurfaces'

const css = readFileSync(new URL('../renderer/assistant/tokens.css', import.meta.url), 'utf8')

function themeBlock(selector: string): string {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '')
  for (const match of source.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const found = (match[1] ?? '').replace(/\s+/g, ' ').trim()
    if (found === selector) return match[2] ?? ''
  }
  throw new Error(`missing ${selector}`)
}

describe('theme surfaces', () => {
  const dark = themeBlock(":root, :root[data-theme='dark']")
  const light = themeBlock(":root[data-theme='light']")

  it('uses the pane, chrome, and sidebar hexes from the token set', () => {
    expect(dark).toContain(`--bg-pane: ${THEME_SURFACES.dark.bg}`)
    expect(dark).toContain(`--bg-chrome: ${THEME_SURFACES.dark.chrome}`)
    expect(dark).toContain(`--bg-sidebar: ${THEME_SURFACES.dark.sidebar}`)
    expect(light).toContain(`--bg-pane: ${THEME_SURFACES.light.bg}`)
    expect(light).toContain(`--bg-chrome: ${THEME_SURFACES.light.chrome}`)
    expect(light).toContain(`--bg-sidebar: ${THEME_SURFACES.light.sidebar}`)
    expect(dark).toContain('--text-primary: #f5f5f5')
    expect(dark).toContain('--text-secondary: #f5f5f5a8')
    expect(dark).toContain('--text-tertiary: #f5f5f58a')
    expect(light).toContain('--text-primary: #1c1c1c')
    expect(light).toContain('--text-secondary: #1c1c1cad')
    expect(light).toContain('--text-tertiary: #1c1c1c8f')
    expect(dark).toContain('--fill-bubble-user: #f5f5f52e')
    expect(light).toContain('--fill-bubble-user: #1c1c1cff')
  })
})
