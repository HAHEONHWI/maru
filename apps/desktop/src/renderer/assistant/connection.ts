import { useEffect, useState } from 'react'
import type { AssistantIndex } from '../../shared/assistant'
import type { MaruServerApi, MaruServerStatus, MaruServerView } from '../../shared/connection'

export type Tone = 'ok' | 'pending' | 'error'

export type Summary = {
  tone: Tone
  text: string
  detail?: string
  action?: string
}

export function maruServerSummary(status: MaruServerStatus): Summary {
  switch (status.kind) {
    case 'off':
      return { tone: 'pending', text: 'Off' }
    case 'connecting':
      return { tone: 'pending', text: 'Connecting…' }
    case 'connected':
      return { tone: 'ok', text: 'Connected' }
    case 'reconnecting':
      return {
        tone: 'pending',
        text: `Reconnecting in ${String(Math.max(1, Math.round(status.retryInMs / 1000)))} s`,
        detail: status.reason,
      }
    case 'refused':
      return { tone: 'error', text: status.reason }
  }
}

export type BotConnection = { connected: boolean; status: MaruServerStatus }

export function botConnection(index: AssistantIndex): BotConnection {
  const status = index.server ?? { kind: 'off' }
  return { connected: status.kind === 'connected', status }
}

export function serverOfflineSummary(status: MaruServerStatus): Summary | null {
  switch (status.kind) {
    case 'connected':
      return null
    case 'off':
      return { tone: 'error', text: 'Maru Server is not paired on this device.' }
    case 'connecting':
      return { tone: 'pending', text: 'Connecting to Maru Server…' }
    case 'reconnecting':
      return {
        tone: 'pending',
        text: 'Maru Server is offline. Reconnecting…',
        detail: status.reason,
      }
    case 'refused':
      return { tone: 'error', text: 'Maru Server refused this device.', detail: status.reason }
  }
}

export function useMaruServerView(api: MaruServerApi): MaruServerView | null {
  const [view, setView] = useState<MaruServerView | null>(null)
  useEffect(() => {
    let live = true
    const off = api.onChange((next) => setView(next))
    void api.get().then((next) => {
      if (live) setView(next)
    })
    return () => {
      live = false
      off()
    }
  }, [api])
  return view
}
