/** Local pin order for the bot roster (spec 0018). Gateway config stays untouched. */

export const PINNED_AGENTS_KEY = 'maru.pinned-agents'

type Listener = () => void

const listeners = new Set<Listener>()
let cached: string[] | null = null
let serverWrite: ((ids: string[]) => void) | null = null

function read(): string[] {
  try {
    const raw = window.localStorage.getItem(PINNED_AGENTS_KEY)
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

export function loadPinnedAgents(): string[] {
  if (cached === null) cached = read()
  return cached
}

export function localPinnedAgents(): string[] {
  return read()
}

export function followServerPins(ids: readonly string[], write: (ids: string[]) => void): void {
  serverWrite = write
  cached = [...ids]
  emit()
}

export function followLocalPins(): void {
  if (serverWrite === null) return
  serverWrite = null
  cached = read()
  emit()
}

export function savePinnedAgents(ids: readonly string[]): void {
  cached = [...ids]
  if (serverWrite) {
    serverWrite(cached)
    emit()
    return
  }
  try {
    window.localStorage.setItem(PINNED_AGENTS_KEY, JSON.stringify(cached))
  } catch {
    // Storage can be unavailable; the pin still applies for this session.
  }
  emit()
}

export function isPinned(agentId: string): boolean {
  return loadPinnedAgents().includes(agentId)
}

export function pinAgent(agentId: string): void {
  const current = loadPinnedAgents()
  if (current.includes(agentId)) return
  savePinnedAgents([...current, agentId])
}

export function unpinAgent(agentId: string): void {
  savePinnedAgents(loadPinnedAgents().filter((id) => id !== agentId))
}

export function clearPinnedAgent(agentId: string): void {
  unpinAgent(agentId)
}

export function subscribePinnedAgents(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Test helper. */
export function resetPinnedAgentsCache(): void {
  cached = null
  serverWrite = null
}
