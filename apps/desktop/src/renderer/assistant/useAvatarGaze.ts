import { useEffect, useRef } from 'react'

const MAX_EYE_OFFSET = 4.4
const GAZE_AREA = '[data-avatar-gaze-agent]'

export function useAvatarGaze(animated: boolean) {
  const avatarRef = useRef<SVGSVGElement>(null)

  useEffect(() => {
    const avatar = avatarRef.current
    if (!avatar || !animated) return
    const agentId = avatar.closest<HTMLElement>(GAZE_AREA)?.dataset.avatarGazeAgent
    if (!agentId) return

    const isInGazeArea = (target: EventTarget | null) =>
      target instanceof Element &&
      target.closest<HTMLElement>(GAZE_AREA)?.dataset.avatarGazeAgent === agentId

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    if (!reducedMotion) return

    let frame: number | null = null
    let pointerX = 0
    let pointerY = 0

    const clearGaze = () => {
      if (frame !== null) {
        window.cancelAnimationFrame(frame)
        frame = null
      }
      if (!avatar.hasAttribute('data-following-pointer')) return
      avatar.removeAttribute('data-following-pointer')
      avatar.style.removeProperty('--avatar-pointer-x')
      avatar.style.removeProperty('--avatar-pointer-y')
    }

    const updateGaze = () => {
      frame = null
      const { left, top, width, height } = avatar.getBoundingClientRect()
      const x = pointerX - (left + width / 2)
      const y = pointerY - (top + height / 2)
      const distance = Math.hypot(x, y)
      if (width === 0) {
        clearGaze()
        return
      }

      const scale = MAX_EYE_OFFSET / Math.max(distance, width / 2)
      avatar.style.setProperty('--avatar-pointer-x', `${(x * scale).toFixed(2)}px`)
      avatar.style.setProperty('--avatar-pointer-y', `${(y * scale).toFixed(2)}px`)
      avatar.toggleAttribute('data-following-pointer', true)
    }

    const onPointerMove = (event: PointerEvent) => {
      if (
        !isInGazeArea(event.target) ||
        reducedMotion.matches ||
        (event.pointerType !== 'mouse' && event.pointerType !== 'pen')
      ) {
        clearGaze()
        return
      }

      pointerX = event.clientX
      pointerY = event.clientY
      frame ??= window.requestAnimationFrame(updateGaze)
    }

    const onPointerOut = (event: PointerEvent) => {
      if (!isInGazeArea(event.relatedTarget)) clearGaze()
    }

    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('pointerout', onPointerOut)
    window.addEventListener('pointercancel', clearGaze)
    window.addEventListener('blur', clearGaze)
    reducedMotion.addEventListener('change', clearGaze)

    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerout', onPointerOut)
      window.removeEventListener('pointercancel', clearGaze)
      window.removeEventListener('blur', clearGaze)
      reducedMotion.removeEventListener('change', clearGaze)
      clearGaze()
    }
  }, [animated])

  return avatarRef
}
