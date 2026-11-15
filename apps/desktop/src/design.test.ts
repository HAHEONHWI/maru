import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const tokensCss = read('./renderer/assistant/tokens.css')
const designMarkdown = read('../../../DESIGN.md')

type Tokens = Record<string, string>

const SELECTORS = {
  shared: ':root',
  dark: ":root, :root[data-theme='dark']",
  light: ":root[data-theme='light']",
} as const

const squash = (text: string) => text.replace(/\s+/g, ' ').trim()

function cssTokens(): Record<keyof typeof SELECTORS, Tokens> {
  const css = tokensCss.replace(/\/\*[\s\S]*?\*\//g, '')
  const blocks = new Map<string, Tokens>()
  for (const [, selector = '', body = ''] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const tokens: Tokens = {}
    for (const declaration of body.split(';')) {
      const match = /^(--[\w-]+):(.*)$/.exec(squash(declaration))
      if (match?.[1] && match[2]) tokens[match[1]] = squash(match[2])
    }
    blocks.set(squash(selector), tokens)
  }
  const block = (selector: string) => {
    const tokens = blocks.get(selector)
    if (!tokens) throw new Error(`tokens.css has no "${selector}" block`)
    return tokens
  }
  return {
    shared: block(SELECTORS.shared),
    dark: block(SELECTORS.dark),
    light: block(SELECTORS.light),
  }
}

/** Token table rows: `| `--token` | `value` |` or `| `--token` | `dark` | `light` |`. */
function designTokens(): Record<keyof typeof SELECTORS, Tokens> {
  const tokens = { shared: {} as Tokens, dark: {} as Tokens, light: {} as Tokens }
  for (const line of designMarkdown.split('\n')) {
    const match = /^\|\s*`(--[\w-]+)`\s*\|(.*)\|\s*$/.exec(line)
    if (!match?.[1] || match[2] === undefined) continue
    const values = match[2].split('|').map((cell) => cell.trim().replace(/^`|`$/g, ''))
    const [first = '', second = ''] = values
    if (values.length === 1) tokens.shared[match[1]] = first
    else {
      tokens.dark[match[1]] = first
      tokens.light[match[1]] = second
    }
  }
  return tokens
}

function luminance(hex: string): number {
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05)
}

const TEXT = ['--text', '--text-muted', '--text-faint', '--danger']
const BACKGROUNDS = ['--bg', '--bg-sidebar', '--surface', '--surface-raised']

describe('DESIGN.md', () => {
  const css = cssTokens()
  const design = designTokens()

  it.each(['shared', 'dark', 'light'] as const)(
    'lists every %s token with its tokens.css value',
    (scope) => {
      expect(design[scope]).toEqual(css[scope])
    },
  )

  it.each(['dark', 'light'] as const)(
    'keeps %s text colors at 4.5:1 on panel surfaces',
    (theme) => {
      const failures = TEXT.flatMap((text) =>
        BACKGROUNDS.flatMap((background) => {
          const ratio = contrast(css[theme][text] ?? '', css[theme][background] ?? '')
          return ratio >= 4.5 ? [] : [`${text} on ${background}: ${ratio.toFixed(2)}`]
        }),
      )
      expect(failures).toEqual([])
    },
  )
})
