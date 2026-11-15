// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import {
  RIGHT_RAIL_WIDTH,
  SIDEBAR_WIDTH,
  clampWidth,
  loadPanelWidth,
  savePanelWidth,
} from './panelWidths'

afterEach(() => {
  window.localStorage.removeItem(SIDEBAR_WIDTH.key)
  window.localStorage.removeItem(RIGHT_RAIL_WIDTH.key)
})

describe('clampWidth', () => {
  it('keeps values inside the range and rounds', () => {
    expect(clampWidth(272.4, 200, 420)).toBe(272)
    expect(clampWidth(150, 200, 420)).toBe(200)
    expect(clampWidth(500, 200, 420)).toBe(420)
  })

  it('falls back to min for non-finite input', () => {
    expect(clampWidth(Number.NaN, 200, 420)).toBe(200)
    expect(clampWidth(Number.POSITIVE_INFINITY, 280, 560)).toBe(280)
  })
})

describe('panel width persistence', () => {
  it('saves and loads a clamped width per panel', () => {
    savePanelWidth(SIDEBAR_WIDTH, 360)
    savePanelWidth(RIGHT_RAIL_WIDTH, 480)
    expect(window.localStorage.getItem(SIDEBAR_WIDTH.key)).toBe('360')
    expect(window.localStorage.getItem(RIGHT_RAIL_WIDTH.key)).toBe('480')
    expect(loadPanelWidth(SIDEBAR_WIDTH)).toBe(360)
    expect(loadPanelWidth(RIGHT_RAIL_WIDTH)).toBe(480)
  })

  it('clamps on save and ignores invalid storage', () => {
    savePanelWidth(SIDEBAR_WIDTH, 999)
    expect(loadPanelWidth(SIDEBAR_WIDTH)).toBe(SIDEBAR_WIDTH.max)

    window.localStorage.setItem(RIGHT_RAIL_WIDTH.key, 'nope')
    expect(loadPanelWidth(RIGHT_RAIL_WIDTH)).toBe(RIGHT_RAIL_WIDTH.default)
  })

  it('returns the default when nothing is stored', () => {
    expect(loadPanelWidth(SIDEBAR_WIDTH)).toBe(SIDEBAR_WIDTH.default)
    expect(loadPanelWidth(RIGHT_RAIL_WIDTH)).toBe(RIGHT_RAIL_WIDTH.default)
  })
})
