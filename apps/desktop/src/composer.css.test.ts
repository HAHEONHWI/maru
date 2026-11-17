import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const panelCss = read('./renderer/assistant/panel.css')

/**
 * Strip comments and collapse whitespace so selector/declaration checks stay
 * stable across formatting. Not a full CSS parser.
 */
function squash(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\s+/g, ' ')
}

function blockBody(css: string, selector: string): string {
  const squashed = squash(css)
  // Match an exact selector list (not a multi-selector that merely ends with it).
  const pattern = new RegExp(
    `(?:^|[}])\\s*(${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})\\s*\\{`,
  )
  const match = pattern.exec(squashed)
  if (!match || match.index === undefined || match[1] === undefined) {
    throw new Error(`missing selector ${selector}`)
  }
  const from = match.index + match[0].length
  const end = squashed.indexOf('}', from)
  if (end < 0) throw new Error(`unclosed block for ${selector}`)
  return squashed.slice(from, end)
}

function hasDecl(body: string, property: string, value: string): boolean {
  return body.includes(`${property}: ${value}`)
}

describe('composer CSS contracts', () => {
  it('lets .composer-input grow from resize() instead of flex-filling the bar', () => {
    const input = blockBody(panelCss, '.composer-input')
    // flex: 1 inside column .composer-bar zeros the basis and ignores JS height.
    expect(hasDecl(input, 'flex', 'none')).toBe(true)
    expect(hasDecl(input, 'min-width', '0')).toBe(true)
    expect(hasDecl(input, 'max-height', 'var(--composer-max-height)')).toBe(true)
    expect(hasDecl(input, 'overflow-y', 'auto')).toBe(true)
  })

  it('keeps the rail child composer on the same .composer-input rules', () => {
    const child = blockBody(panelCss, '.child-composer .composer-input')
    // Only typography override; height/flex come from .composer-input.
    expect(hasDecl(child, 'font-size', 'var(--text-md)')).toBe(true)
    expect(hasDecl(child, 'flex', '1')).toBe(false)
    expect(hasDecl(child, 'flex', 'none')).toBe(false)
  })
})
