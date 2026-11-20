import type { BrowserWindow, IpcMain } from 'electron'
import { broadcastToWindows } from '../broadcast'
import {
  AGENT_APPEARANCE_CHANNELS,
  parseAgentAppearanceOverride,
  type AgentAppearanceMap,
  type AgentAppearanceOverride,
} from '../../shared/agent-appearance'
import type { AgentAppearanceStore } from './store'

type IpcMainLike = Pick<IpcMain, 'handle' | 'removeHandler'>

export type AgentAppearanceIpcDeps = {
  ipc: IpcMainLike
  store: AgentAppearanceStore
  getWindow: () => BrowserWindow | null
  changes?: (listener: (map: AgentAppearanceMap) => void) => () => void
}

function fromWindow(getWindow: () => BrowserWindow | null, sender: unknown): boolean {
  const window = getWindow()
  if (window !== null && !window.isDestroyed() && sender === window.webContents) return true
  // Popped-out pane windows share the preload (ADR 0010).
  const contents = sender as { getType?: () => string }
  try {
    return contents.getType?.() === 'window'
  } catch {
    return false
  }
}

export function registerAgentAppearanceIpc({
  ipc,
  store,
  getWindow,
  changes,
}: AgentAppearanceIpcDeps): () => void {
  const push = (map: AgentAppearanceMap) => {
    const main = getWindow()
    broadcastToWindows(
      AGENT_APPEARANCE_CHANNELS.changed,
      [map],
      main && !main.isDestroyed() ? main.webContents : null,
    )
  }

  const offChanges = changes?.(push) ?? (() => undefined)

  ipc.handle(AGENT_APPEARANCE_CHANNELS.get, async (event) => {
    if (!fromWindow(getWindow, event.sender)) return {}
    return store.load()
  })

  ipc.handle(
    AGENT_APPEARANCE_CHANNELS.set,
    async (event, agentIdRaw: unknown, overrideRaw: unknown): Promise<AgentAppearanceMap> => {
      if (!fromWindow(getWindow, event.sender)) return store.load()
      if (typeof agentIdRaw !== 'string' || agentIdRaw.trim() === '' || agentIdRaw.length > 128) {
        return store.load()
      }
      const agentId = agentIdRaw.trim()
      let override: AgentAppearanceOverride | null = null
      if (overrideRaw !== null) {
        const parsed = parseAgentAppearanceOverride(overrideRaw)
        if (typeof parsed === 'string') return store.load()
        override = Object.keys(parsed).length === 0 ? null : parsed
      }
      const map = await store.set(agentId, override)
      push(map)
      return map
    },
  )

  return () => {
    offChanges()
    ipc.removeHandler(AGENT_APPEARANCE_CHANNELS.get)
    ipc.removeHandler(AGENT_APPEARANCE_CHANNELS.set)
  }
}
