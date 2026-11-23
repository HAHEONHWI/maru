import { createContext, useContext } from 'react'

/** The zoom of the pane a terminal sits in. A terminal applies it to its font size. */
export const TerminalZoomContext = createContext(1)

export function useTerminalZoom(): number {
  return useContext(TerminalZoomContext)
}
