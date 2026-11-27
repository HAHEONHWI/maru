import { useLayoutEffect, useState } from 'react'
import type * as Y from 'yjs'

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
