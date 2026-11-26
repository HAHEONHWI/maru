// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MentionPicker } from './MentionPicker'

const UUID = 'f4b979ba-4c21-4b6e-8a10-111111111111'
const panelCss = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'panel.css'), 'utf8')

function cssBlock(css: string, selector: string): string {
  const squashed = css.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\s+/g, ' ')
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`(?:^|[}])\\s*${escaped}\\s*\\{`).exec(squashed)
  if (!match || match.index === undefined) throw new Error(`missing selector ${selector}`)
  const start = match.index + match[0].length
  const end = squashed.indexOf('}', start)
  if (end < 0) throw new Error(`unclosed block for ${selector}`)
  return squashed.slice(start, end)
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  cleanup()
})

describe('MentionPicker', () => {
  it('shows a name for a UUID bot and a slug id only when it differs from the name', () => {
    render(
      <MentionPicker
        id="mentions"
        activeIndex={0}
        members={[
          { id: UUID, name: 'Field Notes', displayName: 'Field Notes' },
          { id: 'brief', name: 'Morning brief', displayName: 'Morning brief' },
          { id: 'dgsw', name: 'Dgsw', displayName: 'Dgsw' },
        ]}
        onHover={() => undefined}
        onSelect={() => undefined}
      />,
    )
    const options = screen.getAllByRole('option')
    expect(options.map((option) => option.textContent)).toEqual([
      'Field Notes',
      'Morning brief@brief',
      'Dgsw',
    ])
    expect(document.body.textContent).not.toContain(UUID)
  })

  it('keeps each row on one line and ellipsizes the name and the slug', () => {
    const picker = cssBlock(panelCss, '.mention-picker')
    const option = cssBlock(panelCss, '.mention-option')
    const name = cssBlock(panelCss, '.mention-option-name')
    const id = cssBlock(panelCss, '.mention-option-id')
    expect(picker).toContain('overflow-x: hidden')
    expect(option).toContain('flex-wrap: nowrap')
    expect(option).toContain('overflow: hidden')
    expect(name).toContain('text-overflow: ellipsis')
    expect(name).toContain('white-space: nowrap')
    expect(id).toContain('text-overflow: ellipsis')
    expect(id).toContain('white-space: nowrap')
    expect(id).not.toContain('flex-shrink: 0')
  })
})
