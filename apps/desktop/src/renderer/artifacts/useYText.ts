import { useLayoutEffect, useState } from 'react'
import type * as Y from 'yjs'

/**
 * The title input is controlled. React restores the DOM from the last
 * rendered value when a change event runs before the store has a listener.
 * useSyncExternalStore attaches that listener in a passive effect, which the
 * scheduler can defer past the event, so subscribe during layout instead.
 */
export function useYText(text: Y.Text): string {
  const [value, setValue] = useState(() => text.toString())
  useLayoutEffect(() => {
    const pull = (): void => {
      const next = text.toString()
      setValue((previous) => (previous === next ? previous : next))
    }
    pull()
    text.observe(pull)
    return () => text.unobserve(pull)
  }, [text])
  return value
}
