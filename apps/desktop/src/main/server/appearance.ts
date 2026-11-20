import type { Bot } from '@chaeyn/maru-protocol'
import type { AgentAppearanceMap } from '../../shared/agent-appearance'
import { serverBotAppearance } from '../../shared/server-settings'
import type { AgentAppearanceStore } from '../agent-appearance/store'
import type { ServerRoster } from './client'

export function overlayBotAppearance(
  map: AgentAppearanceMap,
  bots: readonly Bot[],
): AgentAppearanceMap {
  let next = map
  for (const bot of bots) {
    const fromBot = serverBotAppearance(bot.appearance)
    if (Object.keys(fromBot).length === 0) continue
    next = { ...next, [bot.id]: { ...next[bot.id], ...fromBot } }
  }
  return next
}

export type BotAppearanceDeps = {
  store: AgentAppearanceStore
  roster: () => ServerRoster
  onRoster: (listener: (roster: ServerRoster) => void) => () => void
  onAppearance: (listener: (map: AgentAppearanceMap) => void) => () => void
}

export type BotAppearanceView = {
  store: AgentAppearanceStore
  changes(listener: (map: AgentAppearanceMap) => void): () => void
}

export function withServerBotAppearance(deps: BotAppearanceDeps): BotAppearanceView {
  const overlay = (map: AgentAppearanceMap) => overlayBotAppearance(map, deps.roster().bots)
  return {
    store: {
      load: async () => overlay(await deps.store.load()),
      set: async (agentId, override) => overlay(await deps.store.set(agentId, override)),
    },
    changes(listener) {
      let shown = ''
      const push = (map: AgentAppearanceMap) => {
        const text = JSON.stringify(map)
        if (text === shown) return
        shown = text
        listener(map)
      }
      const offAppearance = deps.onAppearance((map) => push(overlay(map)))
      const offRoster = deps.onRoster(() => {
        void deps.store.load().then((map) => push(overlay(map)))
      })
      return () => {
        offAppearance()
        offRoster()
      }
    },
  }
}
