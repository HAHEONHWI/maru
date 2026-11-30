import { describe, expect, it, vi } from 'vitest'
import {
  cancelProgrammaticScroll,
  createProgrammaticScroll,
  keyboardScrollIntent,
  pointerOnScrollbar,
  touchScrollIntent,
  wheelScrollIntent,
  type ScrollbarBox,
} from './streamScrollHold'

describe('cancelProgrammaticScroll', () => {
  it('bumps the generation and stops ignoring scroll events', () => {
    const programmatic = createProgrammaticScroll()
    programmatic.ignore = true
    programmatic.generation = 4
    const stopAnimation = vi.fn()
    programmatic.cancelBottomAnimation = stopAnimation
    cancelProgrammaticScroll(programmatic)
    expect(stopAnimation).toHaveBeenCalledOnce()
    expect(programmatic).toEqual({ ignore: false, generation: 5, cancelBottomAnimation: null })
  })
})

describe('scroll intents', () => {
  it('cancels on scroll keys and pauses only when the key moves toward older rows', () => {
    expect(keyboardScrollIntent('ArrowUp', false)).toEqual({ cancel: true, away: true })
    expect(keyboardScrollIntent('PageUp', false)).toEqual({ cancel: true, away: true })
    expect(keyboardScrollIntent('Home', false)).toEqual({ cancel: true, away: true })
    expect(keyboardScrollIntent('ArrowDown', false)).toEqual({ cancel: true, away: false })
    expect(keyboardScrollIntent('PageDown', false)).toEqual({ cancel: true, away: false })
    expect(keyboardScrollIntent('End', false)).toEqual({ cancel: true, away: false })
    expect(keyboardScrollIntent('ArrowUp', true)).toBeNull()
    expect(keyboardScrollIntent('Enter', false)).toBeNull()
  })

  it('cancels a wheel or trackpad tick and pauses only when it scrolls up', () => {
    expect(wheelScrollIntent(-12, false)).toEqual({ cancel: true, away: true })
    expect(wheelScrollIntent(12, false)).toEqual({ cancel: true, away: false })
    expect(wheelScrollIntent(-12, true)).toBeNull()
    expect(wheelScrollIntent(0, false)).toBeNull()
  })

  it('cancels a touch move and pauses when the finger moves down', () => {
    expect(touchScrollIntent(8)).toEqual({ cancel: true, away: true })
    expect(touchScrollIntent(-8)).toEqual({ cancel: true, away: false })
    expect(touchScrollIntent(0)).toBeNull()
    expect(touchScrollIntent(null)).toBeNull()
  })
})

function scrollbar(barX: number, barY = 0): ScrollbarBox {
  return {
    offsetWidth: 400 + barX,
    clientWidth: 400,
    offsetHeight: 600 + barY,
    clientHeight: 600,
    getBoundingClientRect: () => ({
      right: 400 + barX,
      bottom: 600 + barY,
      width: 400 + barX,
      height: 600 + barY,
    }),
  }
}

describe('pointerOnScrollbar', () => {
  it('hits the vertical bar and misses the message text', () => {
    const element = scrollbar(16)
    expect(pointerOnScrollbar(element, 404, 200)).toBe(true)
    expect(pointerOnScrollbar(element, 200, 200)).toBe(false)
  })

  it('hits a horizontal bar', () => {
    expect(pointerOnScrollbar(scrollbar(0, 16), 40, 610)).toBe(true)
    expect(pointerOnScrollbar(scrollbar(0, 16), 40, 200)).toBe(false)
  })

  it('is false when the scroller has no scrollbar or no box', () => {
    expect(pointerOnScrollbar(scrollbar(0), 410, 10)).toBe(false)
    const hidden = scrollbar(16)
    hidden.getBoundingClientRect = () => ({ right: 0, bottom: 0, width: 0, height: 0 })
    expect(pointerOnScrollbar(hidden, 10, 10)).toBe(false)
  })
})
