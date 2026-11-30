import { createContext, useContext } from 'react'

export const TerminalZoomContext = createContext(1)

export function useTerminalZoom(): number {
  return useContext(TerminalZoomContext)
}

export const InheritedCssZoomContext = createContext(1)

export function useInheritedCssZoom(): number {
  return useContext(InheritedCssZoomContext)
}
