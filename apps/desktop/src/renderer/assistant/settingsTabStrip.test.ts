import { describe, expect, it } from 'vitest'
import { horizontalTabDelta, scrollDeltaToReveal } from './settingsTabStrip'

const strip = { left: 0, top: 0, right: 240, bottom: 40 }

describe('scrollDeltaToReveal', () => {
  it('scrolls a tab that sits past the right edge into the strip', () => {
    expect(scrollDeltaToReveal(strip, { left: 480, top: 4, right: 568, bottom: 36 })).toEqual({
      x: 336,
      y: 0,
    })
  })

  it('scrolls a tab back when it is clipped on the left', () => {
    expect(scrollDeltaToReveal(strip, { left: -80, top: 4, right: 8, bottom: 36 })).toEqual({
      x: -88,
      y: 0,
    })
  })

  it('leaves a tab that is already fully visible', () => {
    expect(scrollDeltaToReveal(strip, { left: 16, top: 4, right: 100, bottom: 36 })).toEqual({
      x: 0,
      y: 0,
    })
  })

  it('aligns the selected tab to a tab edge so the left side is not a cut-off icon', () => {
    const tabs = [
      { left: 0, right: 96 },
      { left: 96, right: 220 },
      { left: 220, right: 330 },
      { left: 330, right: 420 },
    ]
    expect(horizontalTabDelta(tabs, 3, 0, 280)).toBe(330)
    expect(horizontalTabDelta(tabs, 0, 0, 200)).toBe(0)
    expect(horizontalTabDelta(tabs, 3, 330, 610)).toBe(0)
  })

  it('scrolls vertically when the strip is a column', () => {
    const column = { left: 0, top: 0, right: 200, bottom: 180 }
    expect(scrollDeltaToReveal(column, { left: 8, top: 220, right: 180, bottom: 252 })).toEqual({
      x: 0,
      y: 80,
    })
  })
})
