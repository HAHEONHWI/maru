import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/** Previous colour names. Renderer rules use the semantic tokens instead. */
const OLD_NAMES = [
  '--accent-line',
  '--accent-soft',
  '--attention-bg',
  '--attention-text',
  '--badge-bg',
  '--badge-text',
  '--bg',
  '--border',
  '--border-focus',
  '--border-strong',
  '--bubble-assistant',
  '--bubble-error',
  '--bubble-user',
  '--button-emphasis-bg',
  '--button-emphasis-text',
  '--button-secondary-bg',
  '--code-bg',
  '--code-inline-bg',
  '--danger',
  '--dot-1',
  '--dot-2',
  '--dot-3',
  '--dot-4',
  '--dot-5',
  '--dot-6',
  '--hover',
  '--hover-strong',
  '--pressed',
  '--scrim',
  '--selected',
  '--status-blocked',
  '--status-done',
  '--status-error',
  '--status-idle',
  '--status-thinking',
  '--status-waiting',
  '--status-working',
  '--success',
  '--surface',
  '--surface-1',
  '--surface-2',
  '--surface-3',
  '--surface-dropdown',
  '--surface-input-focus',
  '--surface-overlay',
  '--surface-raised',
  '--surface-sunken',
  '--switch-knob',
  '--switch-track-off',
  '--switch-track-on',
  '--text',
  '--text-body',
  '--text-inactive',
  '--text-muted',
  '--text-weak',
  '--update-badge',
  '--warning',
]

const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})\b/g
const OLD_NAME = new RegExp(`(?<![\\w-])(?:${OLD_NAMES.join('|')})(?![\\w-])`, 'g')

const rendererRoot = fileURLToPath(new URL('./', import.meta.url))
const tokenSource = join('assistant', 'tokens.css')

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

/** Raw hex colours and pre-#872 variable names. Comments are ignored. */
export function tokenSweepHits(css: string): string[] {
  const source = stripComments(css)
  return [...source.matchAll(HEX), ...source.matchAll(OLD_NAME)].map((match) => match[0])
}

function rendererStyles(): string[] {
  const files: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) walk(path)
      else if (name.endsWith('.css') && relative(rendererRoot, path) !== tokenSource)
        files.push(path)
    }
  }
  walk(rendererRoot)
  return files
}

describe('renderer token sweep', () => {
  it('flags a raw hex and an old variable, and keeps semantic names', () => {
    const sample = [
      'color: #fff; background: var(--surface-1);',
      'border-color: var(--danger); color: var(--text);',
      '/* paint over each other (#835) */',
      'color: var(--text-primary); background: var(--bg-pane);',
      'border-color: var(--border-secondary-translucent);',
      'color: var(--text-danger-primary); background: var(--chrome-bar);',
      'background: var(--bg-hover);',
    ].join('\n')
    expect(tokenSweepHits(sample).sort()).toEqual(['#fff', '--danger', '--surface-1', '--text'])
  })

  it('finds no raw hex or pre-#872 variable in renderer CSS', () => {
    const files = rendererStyles()
    expect(files.length).toBeGreaterThan(10)
    expect(files.some((file) => file.endsWith('panel.css'))).toBe(true)

    const hits = files.flatMap((file) =>
      tokenSweepHits(readFileSync(file, 'utf8')).map(
        (hit) => `${relative(rendererRoot, file)}: ${hit}`,
      ),
    )
    expect(hits).toEqual([])
  })
})
