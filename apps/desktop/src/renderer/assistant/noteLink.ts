import { createContext } from 'react'

export const NOTE_LINK_PREFIX = '#maru-note:'

export const NoteLinkContext = createContext<((target: string) => void) | null>(null)
