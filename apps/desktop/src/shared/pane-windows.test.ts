import { describe, expect, it } from 'vitest'
import { parsePaneWindowOpen } from './pane-windows'

describe('parsePaneWindowOpen', () => {
  it('accepts a valid open payload', () => {
    expect(
      parsePaneWindowOpen({
        id: 'popout-term-1',
        pane: { type: 'pane', id: 'term-1', kind: 'terminal', ref: 'term/local/a' },
        bounds: { x: 10, y: 20, width: 400, height: 300 },
        displayId: 1,
        title: 'dev',
      }),
    ).toEqual({
      id: 'popout-term-1',
      pane: { type: 'pane', id: 'term-1', kind: 'terminal', ref: 'term/local/a' },
      bounds: { x: 10, y: 20, width: 400, height: 300 },
      displayId: 1,
      title: 'dev',
    })
  })

  it('rejects invalid payloads', () => {
    expect(parsePaneWindowOpen(null)).toBeNull()
    expect(parsePaneWindowOpen({ id: '' })).toBeNull()
    expect(
      parsePaneWindowOpen({
        id: 'x',
        pane: { type: 'pane', id: 'p', kind: 'terminal', ref: null },
        bounds: { x: 0, y: 0, width: 0, height: 100 },
        displayId: null,
        title: 't',
      }),
    ).toBeNull()
  })
})
