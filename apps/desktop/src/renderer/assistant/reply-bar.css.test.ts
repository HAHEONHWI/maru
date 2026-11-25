import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const choiceCss = read('./choice-card.css')
const panelCss = read('./panel.css')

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

/** A left rule is a border-left declaration, including width, style, or color. */
function hasLeftBorder(body: string): boolean {
  return /(?:^|;)\s*border-left(?:-width|-style|-color)?\s*:/.test(body)
}

describe('choice card spacing', () => {
  it('halves the horizontal insets with token spacing and keeps the vertical rhythm', () => {
    const card = blockBody(choiceCss, '.choice-card')
    expect(card).toContain('padding-block: var(--space-4)')
    expect(card).toContain('padding-inline: var(--space-2)')
    expect(card).not.toContain('--space-5')

    const option = blockBody(choiceCss, '.choice-card-option')
    expect(option).toContain('padding-block: var(--space-2)')
    expect(option).toContain('padding-inline: var(--space-1-5) var(--space-3)')
  })
})

describe('reply UI', () => {
  it('draws no left border on the composer reply strip or the reply reference', () => {
    expect(hasLeftBorder(blockBody(panelCss, '.reply-quote'))).toBe(false)
    expect(hasLeftBorder(blockBody(panelCss, '.reply-quote:hover:not(:disabled)'))).toBe(false)
    expect(hasLeftBorder(blockBody(panelCss, '.composer-context'))).toBe(false)
    expect(blockBody(panelCss, '.composer-context')).toContain('padding: 0 0 0 var(--space-2)')
  })

  it('keeps the reply icon and the muted excerpt', () => {
    const quote = blockBody(panelCss, '.reply-quote')
    expect(quote).toContain('color: var(--text-secondary)')
    const icon = blockBody(panelCss, '.reply-quote > .icon')
    expect(icon).toContain('color: var(--text-quaternary)')
    const excerpt = blockBody(panelCss, '.reply-quote-text')
    expect(excerpt).toContain('color: var(--text-quaternary)')
    const composerQuote = blockBody(panelCss, '.composer-context-quote')
    expect(composerQuote).toContain('color: var(--text-quaternary)')
  })
})
