import * as RadioGroup from '@radix-ui/react-radio-group'
import { useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import './settings-segmented.css'

type Choice = {
  id: string
  label: string
  lang?: string | undefined
}

type Props = {
  label: string
  value: string
  choices: readonly Choice[]
  onValueChange(value: string): void
}

type Drag = {
  pointerId: number
  startX: number
  startIndex: number
  segmentWidth: number
  direction: number
  moved: boolean
}

const dragThreshold = 4

function dragPosition(drag: Drag, clientX: number, count: number) {
  const distance = (clientX - drag.startX) * drag.direction
  return Math.max(0, Math.min(count - 1, drag.startIndex + distance / drag.segmentWidth))
}

export function SettingsSegmented({ label, value, choices, onValueChange }: Props) {
  const drag = useRef<Drag | null>(null)
  const preventDragClick = useRef(false)
  const [position, setPosition] = useState<number | null>(null)
  const index = choices.findIndex((choice) => choice.id === value)
  const activePosition = position ?? Math.max(0, index)

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || drag.current) return
    preventDragClick.current = false
    if (!(event.target instanceof Element)) return
    const button = event.target.closest<HTMLButtonElement>('button[role="radio"]')
    if (!button || button.parentElement !== event.currentTarget) return
    const startIndex = choices.findIndex((choice) => choice.id === button.value)
    const segmentWidth = button.getBoundingClientRect().width
    if (startIndex < 0 || segmentWidth <= 0) return

    button.setPointerCapture(event.pointerId)
    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startIndex,
      segmentWidth,
      direction: getComputedStyle(event.currentTarget).direction === 'rtl' ? -1 : 1,
      moved: false,
    }
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current
    if (!gesture || gesture.pointerId !== event.pointerId) return
    if (!gesture.moved && Math.abs(event.clientX - gesture.startX) < dragThreshold) return

    gesture.moved = true
    setPosition(dragPosition(gesture, event.clientX, choices.length))
  }

  function finishDrag(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current
    if (!gesture || gesture.pointerId !== event.pointerId) return
    drag.current = null
    if (!gesture.moved) return

    preventDragClick.current = true
    setPosition(null)
    const nextIndex = Math.round(dragPosition(gesture, event.clientX, choices.length))
    const choice = choices[nextIndex]
    if (!choice) return

    const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="radio"]')
    buttons[nextIndex]?.focus({ preventScroll: true })
    if (choice.id !== value) onValueChange(choice.id)
  }

  function cancelDrag(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.pointerId !== event.pointerId) return
    drag.current = null
    setPosition(null)
  }

  return (
    <RadioGroup.Root
      className="segmented settings-segmented"
      aria-label={label}
      orientation="horizontal"
      value={value}
      onValueChange={onValueChange}
      style={
        {
          '--settings-segment-count': Math.max(1, choices.length),
          '--settings-segment-position': activePosition,
        } as CSSProperties
      }
      data-dragging={position === null ? undefined : ''}
      onPointerDown={startDrag}
      onPointerMove={moveDrag}
      onPointerUp={finishDrag}
      onPointerCancel={cancelDrag}
      onLostPointerCapture={cancelDrag}
      onClickCapture={(event) => {
        if (!preventDragClick.current || event.detail === 0) return
        preventDragClick.current = false
        event.preventDefault()
        event.stopPropagation()
      }}
    >
      {choices.map((choice, choiceIndex) => (
        <RadioGroup.Item
          key={choice.id}
          className="segment"
          value={choice.id}
          lang={choice.lang}
          data-preview={choiceIndex === Math.round(activePosition) ? '' : undefined}
        >
          {choice.label}
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  )
}
