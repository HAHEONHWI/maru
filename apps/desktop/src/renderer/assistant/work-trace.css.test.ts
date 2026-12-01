import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const sheets = ['panel.css', 'work-trace.css', 'motion.css'].map((name) => ({
  name,
  css: readFileSync(new URL(`./${name}`, import.meta.url), 'utf8'),
}))

describe('work summary row styles', () => {
  it('never targets the row by position, which would hit the icon slot', () => {
    for (const { name, css } of sheets) {
      expect(css, name).not.toMatch(/\.work-toggle\s*>\s*span:first-child/)
    }
  })

  it('keeps the shimmer off the icon slot', () => {
    const rule = sheets
      .map(({ css }) => css)
      .join('\n')
      .split('}')
      .filter((block) => block.includes('color: transparent'))
      .join('}')
    expect(rule).toContain('.work-toggle-label')
    expect(rule).not.toContain('.work-toggle-icon')
  })
})
