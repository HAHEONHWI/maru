import { useEffect, useState } from 'react'
import type { AssistantIndex } from '../../shared/assistant'
import {
  maruServerMovedText,
  type MaruServerApi,
  type MaruServerStatus,
  type MaruServerView,
} from '../../shared/connection'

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
    case 'moved':
      return { tone: 'error', text: maruServerMovedText(status.moved) }
  }
}

export type BotConnection = { connected: boolean; status: MaruServerStatus }

export function botConnection(
  index: AssistantIndex,
  serverView?: MaruServerView | null,
): BotConnection {
  const status =
    serverView && (serverView.reach !== null || index.server === undefined)
      ? serverView.status
      : (index.server ?? { kind: 'off' })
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
      if (status.code === 'version_mismatch') return { tone: 'error', text: status.reason }
      return { tone: 'error', text: 'Maru Server refused this device.', detail: status.reason }
    case 'moved':
      return { tone: 'error', text: maruServerMovedText(status.moved) }
  }
}

export function useMaruServerView(api: MaruServerApi | null | undefined): MaruServerView | null {
  const [state, setState] = useState<{ api: MaruServerApi; view: MaruServerView } | null>(null)
  useEffect(() => {
    if (!api) return
    let live = true
    let pushed = false
    const off = api.onChange((view) => {
      pushed = true
      setState({ api, view })
    })
    void api.get().then((view) => {
      if (live && !pushed) setState({ api, view })
    })
    return () => {
      live = false
      off()
    }
  }, [api])
  return api && state?.api === api ? state.view : null
}
