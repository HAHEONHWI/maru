import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const panelCss = read('./renderer/assistant/panel.css')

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

describe('sidebar roster CSS contracts', () => {
  it('fits pinned bots into two or three columns, centers partial rows, spreads full rows, and truncates long names', () => {
    const grid = blockBody(panelCss, '.pinned-bot-grid')
    const wideGrid = blockBody(panelCss, ".sidebar[data-roster-layout='wide'] .pinned-bot-grid")
    const fullGrid = blockBody(panelCss, ".pinned-bot-grid[data-full='true']")
    const item = blockBody(panelCss, '.pinned-bot-item')
    expect(hasDecl(grid, '--pinned-bot-cols', '2')).toBe(true)
    expect(hasDecl(grid, 'display', 'flex')).toBe(true)
    expect(hasDecl(grid, 'flex-wrap', 'wrap')).toBe(true)
    expect(hasDecl(grid, 'justify-content', 'center')).toBe(true)
    expect(hasDecl(grid, 'gap', 'var(--space-1)')).toBe(true)
    expect(hasDecl(wideGrid, '--pinned-bot-cols', '3')).toBe(true)
    expect(hasDecl(fullGrid, 'justify-content', 'space-evenly')).toBe(true)
    expect(
      hasDecl(
        item,
        'flex',
        '0 0 calc((100% - (var(--pinned-bot-cols) - 1) * var(--space-1)) / var(--pinned-bot-cols))',
      ),
    ).toBe(true)
    expect(hasDecl(item, 'min-width', '0')).toBe(true)

    const row = blockBody(panelCss, '.pinned-bot-row')
    expect(hasDecl(row, 'display', 'flex')).toBe(true)
    expect(hasDecl(row, 'flex-direction', 'column')).toBe(true)
    expect(hasDecl(row, 'align-items', 'center')).toBe(true)
    expect(hasDecl(row, 'width', '100%')).toBe(true)

    const name = blockBody(panelCss, '.pinned-bot-name')
    expect(hasDecl(name, 'min-width', '0')).toBe(true)
    expect(hasDecl(name, 'max-inline-size', '100%')).toBe(true)
    expect(hasDecl(name, 'overflow', 'hidden')).toBe(true)
    expect(hasDecl(name, 'text-overflow', 'ellipsis')).toBe(true)
    expect(hasDecl(name, 'white-space', 'nowrap')).toBe(true)
  })

  it('keeps the Teams heading in sentence case and shows its chevron when closed or when the heading row is hovered', () => {
    const heading = blockBody(panelCss, '.sidebar-section-toggle')
    expect(hasDecl(heading, 'width', '100%')).toBe(true)
    expect(heading).not.toContain('text-transform')

    const rest = blockBody(panelCss, '.sidebar-section-toggle > .icon')
    expect(hasDecl(rest, 'opacity', '0')).toBe(true)

    const visible = blockBody(
      panelCss,
      ".sidebar-section-toggle[data-state='closed'] > .icon, .sidebar-section-header:hover > .sidebar-section-toggle > .icon",
    )
    expect(hasDecl(visible, 'opacity', '1')).toBe(true)
  })
})
