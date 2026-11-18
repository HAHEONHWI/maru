import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const squash = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\s+/g, ' ')
const panelCss = squash(read('./renderer/assistant/panel.css'))

function zIndexOf(selector: string): string {
  const at = panelCss.indexOf(`${selector} {`)
  if (at < 0) throw new Error(`missing selector ${selector}`)
  const body = panelCss.slice(at, panelCss.indexOf('}', at))
  const match = /z-index: ([^;]+);/.exec(body)
  if (!match?.[1]) throw new Error(`no z-index on ${selector}`)
  return match[1].trim()
}

// jsdom does no hit-testing, so a menu stacked under a modal scrim passes every
// render test while real clicks land on the scrim (Settings → Permissions).
describe('menu layering', () => {
  it('keeps the modal scrim on the overlay layer', () => {
    expect(zIndexOf('.scrim')).toBe('var(--z-overlay)')
  })

  it('lifts a menu opened inside a modal above that modal scrim', () => {
    expect(zIndexOf('.scrim ~ [data-radix-popper-content-wrapper] > .menu')).toBe(
      'calc(var(--z-overlay) + 1)',
    )
  })
})
