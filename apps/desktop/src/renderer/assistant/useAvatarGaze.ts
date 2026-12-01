import { useEffect, useRef } from 'react'

const FOLLOW_DISTANCE = 1.3
const MAX_EYE_OFFSET = 4.4

export function useAvatarGaze() {
  const avatarRef = useRef<SVGSVGElement>(null)

  useEffect(() => {
    const avatar = avatarRef.current
    if (!avatar) return

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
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
      if (width === 0 || distance > width * FOLLOW_DISTANCE) {
        clearGaze()
        return
      }

      const scale = MAX_EYE_OFFSET / Math.max(distance, width / 2)
      avatar.style.setProperty('--avatar-pointer-x', `${(x * scale).toFixed(2)}px`)
      avatar.style.setProperty('--avatar-pointer-y', `${(y * scale).toFixed(2)}px`)
      avatar.toggleAttribute('data-following-pointer', true)
    }

    const onPointerMove = (event: PointerEvent) => {
      if (reducedMotion.matches || (event.pointerType !== 'mouse' && event.pointerType !== 'pen')) {
        clearGaze()
        return
      }

      pointerX = event.clientX
      pointerY = event.clientY
      frame ??= window.requestAnimationFrame(updateGaze)
    }

    const onPointerOut = (event: PointerEvent) => {
      if (event.relatedTarget === null) clearGaze()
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
  }, [])

  return avatarRef
}
