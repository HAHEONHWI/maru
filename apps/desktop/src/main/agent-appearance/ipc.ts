import type { BrowserWindow, IpcMain } from 'electron'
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
}

function fromWindow(getWindow: () => BrowserWindow | null, sender: unknown): boolean {
  const window = getWindow()
  return window !== null && !window.isDestroyed() && sender === window.webContents
}

export function registerAgentAppearanceIpc({
  ipc,
  store,
  getWindow,
}: AgentAppearanceIpcDeps): () => void {
  const push = (map: AgentAppearanceMap) => {
    const window = getWindow()
    if (window && !window.isDestroyed()) {
      window.webContents.send(AGENT_APPEARANCE_CHANNELS.changed, map)
    }
  }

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
    ipc.removeHandler(AGENT_APPEARANCE_CHANNELS.get)
    ipc.removeHandler(AGENT_APPEARANCE_CHANNELS.set)
  }
}
