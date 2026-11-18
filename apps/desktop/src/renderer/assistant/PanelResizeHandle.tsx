import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import { WIDTH_STEP, clampWidth } from './panelWidths'

type Props = {
  label: string
  edge: 'start' | 'end'
  value: number
  min: number
  max: number
  /** +1 grows with pointer X (sidebar); -1 grows as pointer X decreases (right rail). */
  direction: 1 | -1
  onChange(width: number): void
  onReset(): void
  onDragChange?(dragging: boolean): void
  /**
   * When set, dragging or arrowing below `min` calls this instead of clamping
   * (sidebar snaps to the avatar rail).
   */
  onCollapse?(): void
}

export function PanelResizeHandle({
  label,
  edge,
  value,
  min,
  max,
  direction,
  onChange,
  onReset,
  onDragChange,
  onCollapse,
}: Props) {
  const valueRef = useRef(value)
  const originRef = useRef({ pointerX: 0, width: 0 })
  const frameRef = useRef(0)
  const pendingRef = useRef<number | null>(null)
  const draggingRef = useRef(false)
  const collapsePendingRef = useRef(false)

  useEffect(() => {
    valueRef.current = value
  }, [value])

  useEffect(
    () => () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current)
    },
    [],
  )

  const flush = () => {
    frameRef.current = 0
    if (collapsePendingRef.current) {
      collapsePendingRef.current = false
      pendingRef.current = null
      onCollapse?.()
      return
    }
    const next = pendingRef.current
    pendingRef.current = null
    if (next != null) onChange(next)
  }

  const schedule = (next: number) => {
    collapsePendingRef.current = false
    pendingRef.current = next
    if (!frameRef.current) frameRef.current = requestAnimationFrame(flush)
  }

  const scheduleCollapse = () => {
    if (!onCollapse) return
    collapsePendingRef.current = true
    pendingRef.current = null
    if (!frameRef.current) frameRef.current = requestAnimationFrame(flush)
  }

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return
    draggingRef.current = false
    if (frameRef.current) {
      cancelAnimationFrame(frameRef.current)
      flush()
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    onDragChange?.(false)
  }

  // Focusable separator is the WAI-ARIA window splitter pattern; jsx-a11y treats
  // role="separator" as non-interactive and rejects the required listeners/tabIndex.
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- ARIA splitter
    <div
      className="panel-resize-handle"
      data-edge={edge}
      role="separator"
      aria-label={label}
      aria-orientation="vertical"
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- ARIA splitter
      tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.preventDefault()
        draggingRef.current = true
        originRef.current = { pointerX: event.clientX, width: valueRef.current }
        event.currentTarget.setPointerCapture(event.pointerId)
        onDragChange?.(true)
      }}
      onPointerMove={(event) => {
        if (!draggingRef.current) return
        const delta = (event.clientX - originRef.current.pointerX) * direction
        const raw = originRef.current.width + delta
        if (onCollapse && raw < min) {
          scheduleCollapse()
          return
        }
        schedule(clampWidth(raw, min, max))
      }}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={(event) => {
        event.preventDefault()
        onReset()
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault()
          const step = event.key === 'ArrowRight' ? WIDTH_STEP : -WIDTH_STEP
          const raw = value + step * direction
          if (onCollapse && raw < min && raw < value) {
            onCollapse()
            return
          }
          onChange(clampWidth(raw, min, max))
        }
      }}
    />
  )
}
