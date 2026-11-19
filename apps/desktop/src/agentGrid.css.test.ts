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

    expect(grid).toContain('--agent-grid-track:')
    expect(grid).toContain(
      'calc( (100% - (var(--space-1) * (var(--agent-grid-cols) - 1))) / var(--agent-grid-cols) )',
    )

    // The flex item is the menu wrapper. Width on the button alone does not
    // stop a long name from stretching the cell.
    const cell = blockBody(panelCss, '.agent-grid > .agent-grid-cell')
    expect(hasDecl(cell, 'flex-grow', '0')).toBe(true)
    expect(hasDecl(cell, 'flex-shrink', '0')).toBe(true)
    expect(hasDecl(cell, 'flex-basis', 'var(--agent-grid-track)')).toBe(true)
    expect(hasDecl(cell, 'width', 'var(--agent-grid-track)')).toBe(true)
    expect(hasDecl(cell, 'max-width', 'var(--agent-grid-track)')).toBe(true)
    expect(hasDecl(cell, 'min-width', '0')).toBe(true)

    const tile = blockBody(panelCss, '.agent-grid > .agent-grid-cell > .agent-tile')
    expect(hasDecl(tile, 'width', '100%')).toBe(true)
    expect(hasDecl(tile, 'max-width', '100%')).toBe(true)
    expect(hasDecl(tile, 'min-width', '0')).toBe(true)

    const name = blockBody(panelCss, '.agent-tile-name')
    expect(hasDecl(name, 'overflow', 'hidden')).toBe(true)
    expect(hasDecl(name, 'text-overflow', 'ellipsis')).toBe(true)
    expect(hasDecl(name, 'width', '100%')).toBe(true)
    expect(name).toContain('-webkit-line-clamp: 2')
    expect(name).toContain('color: var(--text)')
    expect(name).not.toContain('color: var(--text-muted)')
    expect(squash(panelCss)).not.toContain('.agent-tile-title')
  })

  it('keeps the Groups heading sentence case', () => {
    const heading = blockBody(panelCss, '.groups-heading')
    expect(heading).not.toContain('text-transform')
  })
})
