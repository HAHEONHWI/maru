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

describe('pinned agent-grid CSS contracts', () => {
  it('centres incomplete last rows while keeping equal tile tracks', () => {
    const grid = blockBody(panelCss, '.agent-grid')
    expect(hasDecl(grid, 'display', 'flex')).toBe(true)
    expect(hasDecl(grid, 'flex-wrap', 'wrap')).toBe(true)
    expect(hasDecl(grid, 'justify-content', 'center')).toBe(true)
    expect(grid).toContain('--agent-grid-cols: 3')

    const tile = blockBody(panelCss, '.agent-grid > .agent-tile')
    expect(tile).toContain('flex: 0 0')
    expect(tile).toContain(
      'calc((100% - (var(--space-1) * (var(--agent-grid-cols) - 1))) / var(--agent-grid-cols))',
    )
  })

  it('keeps the Groups heading sentence case', () => {
    const heading = blockBody(panelCss, '.groups-heading')
    expect(heading).not.toContain('text-transform')
  })
})
