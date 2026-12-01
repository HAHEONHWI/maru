// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { SIDEBAR_WIDTH, clampWidth, loadPanelWidth, savePanelWidth } from './panelWidths'

afterEach(() => {
  window.localStorage.removeItem(SIDEBAR_WIDTH.key)
})

describe('clampWidth', () => {
  it('keeps values inside the range and rounds', () => {
    expect(SIDEBAR_WIDTH.min).toBe(160)
    expect(SIDEBAR_WIDTH.max).toBe(420)
    expect(clampWidth(272.4, 160, 420)).toBe(272)
    expect(clampWidth(150, 160, 420)).toBe(160)
    expect(clampWidth(180, 160, 420)).toBe(180)
    expect(clampWidth(500, 160, 420)).toBe(420)
  })

  it('falls back to min for non-finite input', () => {
    expect(clampWidth(Number.NaN, 160, 420)).toBe(160)
    expect(clampWidth(Number.POSITIVE_INFINITY, 160, 420)).toBe(160)
  })
})

describe('panel width persistence', () => {
  it('saves and loads a clamped width per panel', () => {
    savePanelWidth(SIDEBAR_WIDTH, 360)
    expect(window.localStorage.getItem(SIDEBAR_WIDTH.key)).toBe('360')
    expect(loadPanelWidth(SIDEBAR_WIDTH)).toBe(360)
  })

  it('clamps on save and ignores invalid storage', () => {
    savePanelWidth(SIDEBAR_WIDTH, 999)
    expect(loadPanelWidth(SIDEBAR_WIDTH)).toBe(SIDEBAR_WIDTH.max)

    window.localStorage.setItem(SIDEBAR_WIDTH.key, 'nope')
    expect(loadPanelWidth(SIDEBAR_WIDTH)).toBe(SIDEBAR_WIDTH.default)
  })

  it('returns the default when nothing is stored', () => {
    expect(loadPanelWidth(SIDEBAR_WIDTH)).toBe(SIDEBAR_WIDTH.default)
  })
})
