import { useEffect, useState } from 'react'
import { resolvePaneActivityForRuntime, type PaneActivity } from '../../shared/pane-activity'

/**
 * Tracks whether a pane should run at full rate, throttled, or suspended.
 * Maximize concealment is passed in; geometry uses IntersectionObserver.
 */
export function usePaneActivity(options: {
  readonly focused: boolean
  /** When another pane is maximized, this pane is not visible. */
  readonly concealed: boolean
  readonly element: HTMLElement | null
}): PaneActivity {
  const [documentHidden, setDocumentHidden] = useState(() =>
    typeof document === 'undefined' ? false : document.visibilityState === 'hidden',
  )
  const [geometricallyVisible, setGeometricallyVisible] = useState(true)

  useEffect(() => {
    const onVisibility = () => setDocumentHidden(document.visibilityState === 'hidden')
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  useEffect(() => {
    const element = options.element
    if (!element || typeof IntersectionObserver !== 'function') return
    const observer = new IntersectionObserver(
      ([entry]) => {
        setGeometricallyVisible(entry ? entry.isIntersecting && entry.intersectionRatio > 0 : true)
      },
      { threshold: 0 },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [options.element])

  return resolvePaneActivityForRuntime({
    documentHidden,
    paneVisible: !options.concealed && geometricallyVisible,
    focused: options.focused,
  })
}
