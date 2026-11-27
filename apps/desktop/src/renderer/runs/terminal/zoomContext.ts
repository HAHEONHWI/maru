import { createContext, useContext } from 'react'

export const TerminalZoomContext = createContext(1)

export function useTerminalZoom(): number {
  return useContext(TerminalZoomContext)
}
