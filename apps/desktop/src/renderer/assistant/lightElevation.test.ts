import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const panelCss = read('./panel.css')
const tokensCss = read('./tokens.css')

const ELEVATION = ['--shadow-sm', '--shadow-base', '--shadow-popup', '--shadow-lg', '--shadow-xl']
const INK_ALPHA: Record<string, number> = {
  '--shadow-ink-primary': 0x33,
  '--shadow-ink-secondary': 0x1f,
  '--shadow-ink-tertiary': 0x0f,
}

const squash = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\s+/g, ' ')

function blockBody(css: string, selector: string): string {
  const squashed = squash(css)
  const pattern = new RegExp(
    `(?:^|[}])\\s*(${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})\\s*\\{`,
  )
  const match = pattern.exec(squashed)
  if (!match || match.index === undefined) throw new Error(`missing selector ${selector}`)
  const from = match.index + match[0].length
  const end = squashed.indexOf('}', from)
  if (end < 0) throw new Error(`unclosed block for ${selector}`)
  return squashed.slice(from, end)
}

function declarations(body: string): Record<string, string> {
  const tokens: Record<string, string> = {}
  for (const declaration of body.split(';')) {
    const match = /^(--[\w-]+):(.*)$/.exec(declaration.trim())
    if (match?.[1] && match[2]) tokens[match[1]] = match[2].trim()
  }
  return tokens
}

/** Third length in each shadow layer is the blur. */
function maxBlur(value: string): number {
  let max = 0
  for (const layer of value.split(',')) {
    const lengths = [...layer.matchAll(/(-?\d+)px/g)].map((match) => Number(match[1]))
    const blur = lengths[2]
    if (blur === undefined) throw new Error(`no blur in "${layer}"`)
    max = Math.max(max, blur)
  }
  return max
}

function maxAlpha(value: string): number {
  let max = 0
  for (const hex of value.matchAll(/#[0-9a-f]{8}/gi)) {
    max = Math.max(max, Number.parseInt(hex[0].slice(7), 16))
  }
  for (const ref of value.matchAll(/var\((--shadow-ink-[\w-]+)\)/g)) {
    const alpha = INK_ALPHA[ref[1] ?? '']
    if (alpha === undefined) throw new Error(`unknown ink ${ref[1]}`)
    max = Math.max(max, alpha)
  }
  return max
}

describe('light elevation', () => {
  const root = declarations(blockBody(tokensCss, ':root'))
  const dark = declarations(blockBody(tokensCss, ":root, :root[data-theme='dark']"))
  const light = declarations(blockBody(tokensCss, ":root[data-theme='light']"))

  it('keeps dark shadow tokens and softens light opacity and blur', () => {
    for (const name of ELEVATION) {
      const darkValue = dark[name]
      const lightValue = light[name]
      const shared = root[name]
      expect(darkValue, name).toBe(shared)
      expect(lightValue, name).toBeTruthy()
      expect(lightValue, name).not.toBe('none')
      expect(maxBlur(lightValue ?? ''), name).toBeLessThan(maxBlur(shared ?? ''))
      expect(maxAlpha(lightValue ?? ''), name).toBeLessThan(maxAlpha(shared ?? ''))
    }
  })

  it('gives a light settings card a hairline and no drop shadow', () => {
    const card = blockBody(panelCss, '.settings-card')
    expect(card).toContain('var(--shadow-card)')
    const lightCard = blockBody(panelCss, ":root[data-theme='light'] .settings-card")
    expect(lightCard).toContain(
      'box-shadow: inset 0 0 0 var(--hairline) var(--border-secondary-translucent)',
    )
    expect(lightCard).not.toMatch(/shadow-(card|base|sm|lg|xl|popup)/)
  })
})
