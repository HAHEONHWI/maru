/** Local hidden-bot ids for the roster "Hidden bots" section (issue #225). */

export const HIDDEN_AGENTS_KEY = 'maru.hidden-agents'

type Listener = () => void

const listeners = new Set<Listener>()
let cached: string[] | null = null

function read(): string[] {
  try {
    const raw = window.localStorage.getItem(HIDDEN_AGENTS_KEY)
    if (raw == null || raw === '') return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((id): id is string => typeof id === 'string' && id.trim() !== '')
  } catch {
    return []
  }
}

function emit(): void {
  for (const listener of listeners) listener()
}

export function loadHiddenAgents(): string[] {
  if (cached === null) cached = read()
  return cached
}

export function saveHiddenAgents(ids: readonly string[]): void {
  cached = [...ids]
  try {
    window.localStorage.setItem(HIDDEN_AGENTS_KEY, JSON.stringify(cached))
  } catch {
    // Storage can be unavailable; the hide still applies for this session.
  }
  emit()
}

export function isHidden(agentId: string): boolean {
  return loadHiddenAgents().includes(agentId)
}

export function hideAgent(agentId: string): void {
  const current = loadHiddenAgents()
  if (current.includes(agentId)) return
  saveHiddenAgents([...current, agentId])
}

export function unhideAgent(agentId: string): void {
  saveHiddenAgents(loadHiddenAgents().filter((id) => id !== agentId))
}

export function clearHiddenAgent(agentId: string): void {
  unhideAgent(agentId)
}

export function subscribeHiddenAgents(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Test helper. */
export function resetHiddenAgentsCache(): void {
  cached = null
}
