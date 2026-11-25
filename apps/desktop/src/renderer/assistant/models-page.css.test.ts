import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync(new URL('./models-page.css', import.meta.url), 'utf8').replace(/\s+/g, ' ')

function block(selector: string): string {
  const pattern = new RegExp(
    `(?:^|[}])\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{`,
  )
  const match = pattern.exec(css)
  if (!match) throw new Error(`missing selector ${selector}`)
  const from = match.index + match[0].length
  const end = css.indexOf('}', from)
  return css.slice(from, end)
}

describe('models provider rows', () => {
  it('gives every row the same status column', () => {
    const row = block('.models-row, .models-connect-row')
    expect(row).toContain('var(--size-swatch)')
    expect(row).toContain('calc(var(--space-8) * 6)')
    const status = block('.models-row .models-status')
    expect(status).toContain('text-overflow: ellipsis')
    expect(status).toContain('white-space: nowrap')
    expect(status).toContain('text-align: right')
  })
})
