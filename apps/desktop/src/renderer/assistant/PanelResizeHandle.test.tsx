// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PanelResizeHandle } from './PanelResizeHandle'
import { SIDEBAR_WIDTH, WIDTH_STEP } from './panelWidths'

afterEach(cleanup)

describe('PanelResizeHandle', () => {
  it('exposes separator semantics and adjusts with arrow keys', () => {
    const onChange = vi.fn()
    const onReset = vi.fn()
    render(
      <PanelResizeHandle
        label="Resize sidebar"
        edge="end"
        value={SIDEBAR_WIDTH.default}
        min={SIDEBAR_WIDTH.min}
        max={SIDEBAR_WIDTH.max}
        direction={1}
        onChange={onChange}
        onReset={onReset}
      />,
    )

    const handle = screen.getByRole('separator', { name: 'Resize sidebar' })
    expect(handle.getAttribute('aria-orientation')).toBe('vertical')
    expect(handle.getAttribute('aria-valuenow')).toBe(String(SIDEBAR_WIDTH.default))
    expect(handle.getAttribute('aria-valuemin')).toBe(String(SIDEBAR_WIDTH.min))
    expect(handle.getAttribute('aria-valuemax')).toBe(String(SIDEBAR_WIDTH.max))

    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    expect(onChange).toHaveBeenCalledWith(SIDEBAR_WIDTH.default + WIDTH_STEP)

    fireEvent.keyDown(handle, { key: 'ArrowLeft' })
    expect(onChange).toHaveBeenCalledWith(SIDEBAR_WIDTH.default - WIDTH_STEP)
  })

  it('grows the right rail when ArrowLeft moves its leading edge', () => {
    const onChange = vi.fn()
    render(
      <PanelResizeHandle
        label="Resize activity panel"
        edge="start"
        value={320}
        min={280}
        max={560}
        direction={-1}
        onChange={onChange}
        onReset={vi.fn()}
      />,
    )

    fireEvent.keyDown(screen.getByRole('separator', { name: 'Resize activity panel' }), {
      key: 'ArrowLeft',
    })
    expect(onChange).toHaveBeenCalledWith(320 + WIDTH_STEP)
  })

  it('resets to the default on double-click', () => {
    const onReset = vi.fn()
    render(
      <PanelResizeHandle
        label="Resize sidebar"
        edge="end"
        value={360}
        min={SIDEBAR_WIDTH.min}
        max={SIDEBAR_WIDTH.max}
        direction={1}
        onChange={vi.fn()}
        onReset={onReset}
      />,
    )

    fireEvent.doubleClick(screen.getByRole('separator', { name: 'Resize sidebar' }))
    expect(onReset).toHaveBeenCalledTimes(1)
  })

  it('clamps keyboard steps at the min and max', () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <PanelResizeHandle
        label="Resize sidebar"
        edge="end"
        value={SIDEBAR_WIDTH.max}
        min={SIDEBAR_WIDTH.min}
        max={SIDEBAR_WIDTH.max}
        direction={1}
        onChange={onChange}
        onReset={vi.fn()}
      />,
    )

    fireEvent.keyDown(screen.getByRole('separator', { name: 'Resize sidebar' }), {
      key: 'ArrowRight',
    })
    expect(onChange).toHaveBeenCalledWith(SIDEBAR_WIDTH.max)

    rerender(
      <PanelResizeHandle
        label="Resize sidebar"
        edge="end"
        value={SIDEBAR_WIDTH.min}
        min={SIDEBAR_WIDTH.min}
        max={SIDEBAR_WIDTH.max}
        direction={1}
        onChange={onChange}
        onReset={vi.fn()}
      />,
    )
    fireEvent.keyDown(screen.getByRole('separator', { name: 'Resize sidebar' }), {
      key: 'ArrowLeft',
    })
    expect(onChange).toHaveBeenCalledWith(SIDEBAR_WIDTH.min)
  })

  it('snaps below min to onCollapse instead of clamping', () => {
    const onChange = vi.fn()
    const onCollapse = vi.fn()
    render(
      <PanelResizeHandle
        label="Resize sidebar"
        edge="end"
        value={SIDEBAR_WIDTH.min}
        min={SIDEBAR_WIDTH.min}
        max={SIDEBAR_WIDTH.max}
        direction={1}
        onChange={onChange}
        onReset={vi.fn()}
        onCollapse={onCollapse}
      />,
    )

    fireEvent.keyDown(screen.getByRole('separator', { name: 'Resize sidebar' }), {
      key: 'ArrowLeft',
    })
    expect(onCollapse).toHaveBeenCalledTimes(1)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('expands from below min to min on a growing arrow step', () => {
    const onChange = vi.fn()
    const onCollapse = vi.fn()
    render(
      <PanelResizeHandle
        label="Resize sidebar"
        edge="end"
        value={64}
        min={SIDEBAR_WIDTH.min}
        max={SIDEBAR_WIDTH.max}
        direction={1}
        onChange={onChange}
        onReset={vi.fn()}
        onCollapse={onCollapse}
      />,
    )

    fireEvent.keyDown(screen.getByRole('separator', { name: 'Resize sidebar' }), {
      key: 'ArrowRight',
    })
    expect(onChange).toHaveBeenCalledWith(160)
    expect(onCollapse).not.toHaveBeenCalled()
  })

  it('stays expanded at 175px and collapses only when dragged below 160px', () => {
    const onChange = vi.fn()
    const onCollapse = vi.fn()
    render(
      <PanelResizeHandle
        label="Resize sidebar"
        edge="end"
        value={200}
        min={SIDEBAR_WIDTH.min}
        max={SIDEBAR_WIDTH.max}
        direction={1}
        onChange={onChange}
        onReset={vi.fn()}
        onCollapse={onCollapse}
      />,
    )

    const handle = screen.getByRole('separator', { name: 'Resize sidebar' })
    Object.assign(handle, {
      setPointerCapture: () => undefined,
      hasPointerCapture: () => false,
    })

    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 200 })
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 175 })
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 175 })
    expect(onChange).toHaveBeenCalledWith(175)
    expect(onCollapse).not.toHaveBeenCalled()

    fireEvent.pointerDown(handle, { button: 0, pointerId: 2, clientX: 200 })
    fireEvent.pointerMove(handle, { pointerId: 2, clientX: 150 })
    fireEvent.pointerUp(handle, { pointerId: 2, clientX: 150 })
    expect(onCollapse).toHaveBeenCalledTimes(1)
  })
})
