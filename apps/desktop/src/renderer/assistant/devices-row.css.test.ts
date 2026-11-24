import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync(new URL('./panel.css', import.meta.url), 'utf8').replace(/\s+/g, ' ')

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

describe('device row layout', () => {
  it('lets the text use the width beside the actions', () => {
    const control = block('.devices-row > .settings-row-control:not(.devices-rename)')
    expect(control).toContain('flex: 0 0 auto')
    expect(control).toContain('width: auto')
  })

  it('keeps an address on one line and action buttons on one line', () => {
    const address = block('.devices-address')
    expect(address).toContain('flex: 0 1 auto')
    expect(address).toContain('text-overflow: ellipsis')
    expect(address).toContain('white-space: nowrap')
    expect(address).toContain('user-select: all')
    const actions = block('.devices-row-actions > .text-button')
    expect(actions).toContain('white-space: nowrap')
  })
})
