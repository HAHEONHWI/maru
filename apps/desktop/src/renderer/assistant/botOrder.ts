import type { Agent } from '../../shared/assistant'
import { readMigrated } from './migratedStorage'

export const BOT_ORDER_KEY = 'maru.bot-order'
const LEGACY_BOT_ORDER_KEY = 'maru.agent-order'

type Listener = () => void

const listeners = new Set<Listener>()
let cached: string[] | null = null

function read(): string[] {
  try {
    const raw = readMigrated(BOT_ORDER_KEY, LEGACY_BOT_ORDER_KEY)
    if (raw == null || raw === '') return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const seen = new Set<string>()
    const ids: string[] = []
    for (const item of parsed) {
      if (typeof item !== 'string') continue
      const id = item.trim()
      if (!id || seen.has(id)) continue
      seen.add(id)
      ids.push(id)
    }
    return ids
  } catch {
    return []
  }
}

function emit(): void {
  for (const listener of listeners) listener()
}

export function loadBotOrder(): string[] {
  if (cached === null) cached = read()
  return cached
}

export function saveBotOrder(ids: readonly string[]): void {
  const seen = new Set<string>()
  const next: string[] = []
  for (const item of ids) {
    const id = item.trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    next.push(id)
  }
  cached = next
  try {
    window.localStorage.setItem(BOT_ORDER_KEY, JSON.stringify(cached))
  } catch {
    emit()
    return
  }
  emit()
}

export function clearBotOrder(agentId: string): void {
  const current = loadBotOrder()
  if (!current.includes(agentId)) return
  saveBotOrder(current.filter((id) => id !== agentId))
}

export function orderBots(agents: readonly Agent[], savedOrder: readonly string[]): Agent[] {
  if (savedOrder.length === 0 || agents.length <= 1) return [...agents]
  const byId = new Map(agents.map((agent) => [agent.id, agent]))
  const ordered: Agent[] = []
  const placed = new Set<string>()
  for (const id of savedOrder) {
    const agent = byId.get(id)
    if (!agent || placed.has(id)) continue
    placed.add(id)
    ordered.push(agent)
  }
  for (const agent of agents) {
    if (!placed.has(agent.id)) ordered.push(agent)
  }
  return ordered
}

export type BotDropPosition = 'before' | 'after'

export function reorderIds(
  ids: readonly string[],
  fromId: string,
  toId: string,
  position: BotDropPosition,
): string[] {
  if (fromId === toId) return [...ids]
  const fromIndex = ids.indexOf(fromId)
  const toIndex = ids.indexOf(toId)
  if (fromIndex < 0 || toIndex < 0) return [...ids]
  const next = [...ids]
  const [moved] = next.splice(fromIndex, 1)
  if (moved === undefined) return [...ids]
  const insertionIndex = toIndex + (position === 'after' ? 1 : 0) - (fromIndex < toIndex ? 1 : 0)
  next.splice(insertionIndex, 0, moved)
  return next
}

export function moveIdBy(ids: readonly string[], id: string, delta: -1 | 1): string[] {
  const index = ids.indexOf(id)
  const target = index + delta
  if (index < 0 || target < 0 || target >= ids.length) return [...ids]
  const next = [...ids]
  const [moved] = next.splice(index, 1)
  if (moved === undefined) return [...ids]
  next.splice(target, 0, moved)
  return next
}

export function mergeReorderedIds(
  visibleReordered: readonly string[],
  stored: readonly string[],
): string[] {
  const visibleSet = new Set(visibleReordered)
  return [...visibleReordered, ...stored.filter((id) => !visibleSet.has(id))]
}

export function subscribeBotOrder(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function resetBotOrderCache(): void {
  cached = null
}
