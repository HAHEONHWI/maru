import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { inlineLogo } from './inline-logo'

const apps = join(__dirname, 'vendor/apps')

function read(name: string): string {
  return readFileSync(join(apps, name), 'utf8')
}

describe('inlineLogo', () => {
  it('keeps each path colour and drops the document prolog', () => {
    const logo = inlineLogo(read('gmail.svg'))
    expect(logo.startsWith('<svg class="app-mark app-mark-logo" aria-hidden="true"')).toBe(true)
    expect(logo).toContain('fill="#4285f4"')
    expect(logo).toContain('fill="#34a853"')
    expect(logo).toContain('fill="#fbbc04"')
    expect(logo).toContain('fill="#ea4335"')
    expect(logo).not.toContain('<?xml')
  })

  it('keeps the Figma circle and the Notion cutout', () => {
    expect(inlineLogo(read('figma.svg'))).toContain('fill="#00B6FF"')
    const notion = inlineLogo(read('notion.svg'))
    expect(notion).toContain('fill="#fff"')
    expect(notion).toContain('fill="#000"')
    expect(notion).toContain('fill-rule="evenodd"')
  })

  it('gives the Slack mark a viewBox from its published size', () => {
    const logo = inlineLogo(read('slack.svg'))
    expect(logo).toContain('viewBox="0 0 127 127"')
    expect(logo).toContain('fill="#E01E5A"')
    expect(logo).not.toContain('width=')
    expect(logo).not.toContain('height=')
  })

  it('drops width, height, and id so the tile can size the drawing', () => {
    const logo = inlineLogo(
      '<svg id="mark" width="127" height="127" viewBox="0 0 127 127"><path d="M0 0" fill="#E01E5A"/></svg>',
    )
    expect(logo).not.toContain('width=')
    expect(logo).not.toContain('height=')
    expect(logo).not.toContain('id=')
    expect(logo).toContain('viewBox="0 0 127 127"')
    expect(logo).toContain('d="M0 0"')
  })

  it('refuses a script or a remote image', () => {
    expect(() => inlineLogo('<svg viewBox="0 0 1 1"><script>bad</script></svg>')).toThrow(
      /plain drawing/,
    )
    expect(() =>
      inlineLogo('<svg viewBox="0 0 1 1"><image href="https://example.com/a.svg"/></svg>'),
    ).toThrow(/plain drawing/)
  })
})
