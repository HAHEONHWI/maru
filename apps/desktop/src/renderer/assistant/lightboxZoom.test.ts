import { describe, expect, it } from 'vitest'
import {
  MAX_LIGHTBOX_ZOOM,
  clampLightboxZoom,
  clampPan,
  classifyWheelEvent,
  computeFitScale,
  doubleClickZoomTarget,
  isAtFitZoom,
  matchLightboxZoomKey,
  stepLightboxZoom,
  zoomAroundPoint,
} from './lightboxZoom'

describe('lightbox zoom limits and fit scale', () => {
  it('fits large images within 90% of the viewport without upscaling small images', () => {
    expect(
      computeFitScale({ width: 2400, height: 1600 }, { width: 1200, height: 800 }),
    ).toBeCloseTo(0.45, 5)
    expect(computeFitScale({ width: 400, height: 300 }, { width: 1200, height: 800 })).toBe(1)
    expect(computeFitScale({ width: 0, height: 0 }, { width: 1200, height: 800 })).toBe(1)
  })

  it('clamps zoom between fit scale and 800%', () => {
    expect(clampLightboxZoom(0.1, 0.45)).toBe(0.45)
    expect(clampLightboxZoom(0.4505, 0.45)).toBe(0.45)
    expect(clampLightboxZoom(2.5, 0.45)).toBe(2.5)
    expect(clampLightboxZoom(12, 0.45)).toBe(MAX_LIGHTBOX_ZOOM)
    expect(clampLightboxZoom(Number.NaN, 0.5)).toBe(0.5)
  })

  it('toggles fit and 100% on double-click for large images and 200% when already at 100%', () => {
    expect(isAtFitZoom(0.45, 0.45)).toBe(true)
    expect(doubleClickZoomTarget(0.45, 0.45)).toBe(1)
    expect(doubleClickZoomTarget(1, 0.45)).toBe(0.45)
    expect(doubleClickZoomTarget(2.5, 0.45)).toBe(0.45)

    expect(doubleClickZoomTarget(1, 1)).toBe(2)
    expect(doubleClickZoomTarget(2, 1)).toBe(1)
  })

  it('steps zoom in, out, and back to fit within bounds', () => {
    const up = stepLightboxZoom(1, 0.5, 'in')
    expect(up).toBeGreaterThan(1)
    expect(stepLightboxZoom(up, 0.5, 'out')).toBeCloseTo(1, 5)
    expect(stepLightboxZoom(3, 0.5, 'reset')).toBe(0.5)
    expect(stepLightboxZoom(MAX_LIGHTBOX_ZOOM, 0.5, 'in')).toBe(MAX_LIGHTBOX_ZOOM)
    expect(stepLightboxZoom(0.5, 0.5, 'out')).toBe(0.5)
  })

  it('zooms around the pointer and clamps pan so the image never leaves the viewport', () => {
    const pan = zoomAroundPoint({ x: 0, y: 0 }, 1, 2, { x: 100, y: -50 })
    expect(pan).toEqual({ x: -100, y: 50 })

    expect(
      clampPan({ x: 500, y: -500 }, { width: 1600, height: 1000 }, { width: 1000, height: 800 }),
    ).toEqual({ x: 300, y: -100 })
    expect(
      clampPan({ x: 120, y: -80 }, { width: 800, height: 600 }, { width: 1000, height: 800 }),
    ).toEqual({ x: 0, y: 0 })
  })
})

describe('classifyWheelEvent', () => {
  it('treats ctrlKey wheel events as pinch zoom around the pointer', () => {
    const zoomIn = classifyWheelEvent(
      { deltaX: 0, deltaY: -8, deltaMode: 0, ctrlKey: true },
      { zoomed: false },
    )
    expect(zoomIn.kind).toBe('zoom')
    if (zoomIn.kind === 'zoom') {
      expect(zoomIn.source).toBe('pinch')
      expect(zoomIn.factor).toBeGreaterThan(1)
    }

    const zoomOut = classifyWheelEvent(
      { deltaX: 0, deltaY: 8, deltaMode: 0, ctrlKey: true },
      { zoomed: true },
    )
    expect(zoomOut.kind).toBe('zoom')
    if (zoomOut.kind === 'zoom') {
      expect(zoomOut.source).toBe('pinch')
      expect(zoomOut.factor).toBeLessThan(1)
    }
  })

  it('zooms on discrete mouse wheel events in pixel, line, and page modes', () => {
    const pixelNotch = classifyWheelEvent(
      { deltaX: 0, deltaY: -100, deltaMode: 0, ctrlKey: false },
      { zoomed: false },
    )
    expect(pixelNotch.kind).toBe('zoom')
    if (pixelNotch.kind === 'zoom') {
      expect(pixelNotch.source).toBe('wheel')
      expect(pixelNotch.factor).toBeGreaterThan(1)
    }

    const wheel120 = classifyWheelEvent(
      { deltaX: 0, deltaY: 120, deltaMode: 0, ctrlKey: false },
      { zoomed: true },
    )
    expect(wheel120.kind).toBe('zoom')
    if (wheel120.kind === 'zoom') {
      expect(wheel120.source).toBe('wheel')
      expect(wheel120.factor).toBeLessThan(1)
    }

    const lineMode = classifyWheelEvent(
      { deltaX: 0, deltaY: -3, deltaMode: 1, ctrlKey: false },
      { zoomed: false },
    )
    expect(lineMode.kind).toBe('zoom')

    const pageMode = classifyWheelEvent(
      { deltaX: 0, deltaY: 1, deltaMode: 2, ctrlKey: false },
      { zoomed: true },
    )
    expect(pageMode.kind).toBe('zoom')
  })

  it('never zooms on trackpad two-finger scroll: ignores at fit and pans when zoomed', () => {
    const smallVerticalFit = classifyWheelEvent(
      { deltaX: 0, deltaY: 12, deltaMode: 0, ctrlKey: false },
      { zoomed: false },
    )
    expect(smallVerticalFit).toEqual({ kind: 'ignore', isTrackpad: true })

    const smallVerticalZoomed = classifyWheelEvent(
      { deltaX: 0, deltaY: 12, deltaMode: 0, ctrlKey: false },
      { zoomed: true },
    )
    expect(smallVerticalZoomed).toEqual({ kind: 'pan', dx: 0, dy: -12, isTrackpad: true })

    const diagonalFit = classifyWheelEvent(
      { deltaX: 6, deltaY: 64, deltaMode: 0, ctrlKey: false },
      { zoomed: false },
    )
    expect(diagonalFit).toEqual({ kind: 'ignore', isTrackpad: true })

    const diagonalZoomed = classifyWheelEvent(
      { deltaX: 6, deltaY: -18, deltaMode: 0, ctrlKey: false },
      { zoomed: true },
    )
    expect(diagonalZoomed).toEqual({ kind: 'pan', dx: -6, dy: 18, isTrackpad: true })

    const fractionalZoomed = classifyWheelEvent(
      { deltaX: 0, deltaY: 54.5, deltaMode: 0, ctrlKey: false },
      { zoomed: true },
    )
    expect(fractionalZoomed).toEqual({ kind: 'pan', dx: 0, dy: -54.5, isTrackpad: true })
  })

  it('keeps fast trackpad momentum scroll from zooming while allowing pinch or later mouse wheel', () => {
    const peakFlick = classifyWheelEvent(
      { deltaX: 0, deltaY: 120, deltaMode: 0, ctrlKey: false },
      { zoomed: false, lastTrackpadAt: 1000, now: 1050 },
    )
    expect(peakFlick).toEqual({ kind: 'ignore', isTrackpad: true })

    const peakFlickZoomed = classifyWheelEvent(
      { deltaX: 0, deltaY: 120, deltaMode: 0, ctrlKey: false },
      { zoomed: true, lastTrackpadAt: 1000, now: 1050 },
    )
    expect(peakFlickZoomed).toEqual({ kind: 'pan', dx: 0, dy: -120, isTrackpad: true })

    const pinchDuringScroll = classifyWheelEvent(
      { deltaX: 0, deltaY: -6, deltaMode: 0, ctrlKey: true },
      { zoomed: true, lastTrackpadAt: 1000, now: 1050 },
    )
    expect(pinchDuringScroll.kind).toBe('zoom')

    const laterMouseWheel = classifyWheelEvent(
      { deltaX: 0, deltaY: -100, deltaMode: 0, ctrlKey: false },
      { zoomed: false, lastTrackpadAt: 1000, now: 1500 },
    )
    expect(laterMouseWheel.kind).toBe('zoom')
  })

  it('ignores zero-delta wheel events', () => {
    expect(
      classifyWheelEvent({ deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false }, { zoomed: true }),
    ).toEqual({ kind: 'ignore', isTrackpad: false })
  })
})

describe('matchLightboxZoomKey', () => {
  it('matches Cmd+, Cmd-, Cmd0 on macOS and Ctrl+, Ctrl-, Ctrl0 elsewhere', () => {
    const base = { key: '', code: '', metaKey: false, ctrlKey: false, altKey: false }
    expect(matchLightboxZoomKey({ ...base, metaKey: true, key: '=' }, 'darwin')).toBe('in')
    expect(matchLightboxZoomKey({ ...base, metaKey: true, key: '+' }, 'darwin')).toBe('in')
    expect(matchLightboxZoomKey({ ...base, metaKey: true, key: '-' }, 'darwin')).toBe('out')
    expect(matchLightboxZoomKey({ ...base, metaKey: true, key: '0' }, 'darwin')).toBe('reset')
    expect(matchLightboxZoomKey({ ...base, ctrlKey: true, key: '=' }, 'darwin')).toBeNull()

    expect(matchLightboxZoomKey({ ...base, ctrlKey: true, key: '=' }, 'linux')).toBe('in')
    expect(matchLightboxZoomKey({ ...base, ctrlKey: true, code: 'Equal' }, 'linux')).toBe('in')
    expect(matchLightboxZoomKey({ ...base, ctrlKey: true, key: '-' }, 'linux')).toBe('out')
    expect(matchLightboxZoomKey({ ...base, ctrlKey: true, key: '0' }, 'linux')).toBe('reset')
    expect(matchLightboxZoomKey({ ...base, metaKey: true, key: '=' }, 'linux')).toBeNull()
    expect(
      matchLightboxZoomKey({ ...base, ctrlKey: true, altKey: true, key: '=' }, 'linux'),
    ).toBeNull()
  })
})
