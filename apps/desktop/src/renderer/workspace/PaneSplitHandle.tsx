import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'

type Props = {
  orientation: 'horizontal' | 'vertical'
  label: string
  /** Index of the child before this gutter. */
  index: number
  sizes: readonly number[]
  onResize(sizes: readonly number[]): void
  onNudge(delta: number): void
  onReset(): void
  onDragChange?(dragging: boolean): void
}

/**
 * Separator between panes. Reuses the panel-resize-handle look with both orientations.
 * Arrow keys move by 2% of the parent; double-click splits evenly (spec 0013).
 */
export function PaneSplitHandle({
  orientation,
  label,
  index,
  sizes,
  onResize,
  onNudge,
  onReset,
  onDragChange,
}: Props) {
  const originRef = useRef({ pointer: 0, parentSize: 1, sizes: sizes as number[] })
  const frameRef = useRef(0)
  const pendingRef = useRef<number[] | null>(null)
  const draggingRef = useRef(false)

  useEffect(
    () => () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current)
    },
    [],
  )

  const flush = () => {
    frameRef.current = 0
    const next = pendingRef.current
    pendingRef.current = null
    if (next) onResize(next)
  }

  const schedule = (next: number[]) => {
    pendingRef.current = next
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

  const vertical = orientation === 'vertical'

  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- ARIA splitter
    <div
      className="pane-split-handle"
      data-orientation={orientation}
      role="separator"
      aria-label={label}
      aria-orientation={orientation}
      aria-valuetext={`Between panes ${index + 1} and ${index + 2}`}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- ARIA splitter
      tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.preventDefault()
        const parent = event.currentTarget.parentElement
        const size =
          parent == null ? 1 : Math.max(1, vertical ? parent.clientWidth : parent.clientHeight)
        draggingRef.current = true
        originRef.current = {
          pointer: vertical ? event.clientX : event.clientY,
          parentSize: size,
          sizes: [...sizes],
        }
        event.currentTarget.setPointerCapture(event.pointerId)
        onDragChange?.(true)
      }}
      onPointerMove={(event) => {
        if (!draggingRef.current) return
        const pointer = vertical ? event.clientX : event.clientY
        const delta = (pointer - originRef.current.pointer) / originRef.current.parentSize
        const start = originRef.current.sizes
        const left = start[index] ?? 0
        const right = start[index + 1] ?? 0
        const pair = left + right
        const min = Math.min(0.05, pair / 2)
        const nextLeft = Math.min(pair - min, Math.max(min, left + delta))
        const next = [...start]
        next[index] = nextLeft
        next[index + 1] = pair - nextLeft
        schedule(next)
      }}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={(event) => {
        event.preventDefault()
        onReset()
      }}
      onKeyDown={(event) => {
        const forward = vertical ? event.key === 'ArrowRight' : event.key === 'ArrowDown'
        const backward = vertical ? event.key === 'ArrowLeft' : event.key === 'ArrowUp'
        if (!forward && !backward) return
        event.preventDefault()
        onNudge(forward ? 0.02 : -0.02)
      }}
    />
  )
}
