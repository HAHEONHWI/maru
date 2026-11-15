import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import {
  parseAgentAppearanceMap,
  type AgentAppearanceMap,
  type AgentAppearanceOverride,
} from '../../shared/agent-appearance'

export interface AgentAppearanceStore {
  load(): Promise<AgentAppearanceMap>
  set(agentId: string, override: AgentAppearanceOverride | null): Promise<AgentAppearanceMap>
}

export function createAgentAppearanceStore(file: string): AgentAppearanceStore {
  let cache: AgentAppearanceMap | null = null

  async function read(): Promise<AgentAppearanceMap> {
    if (cache) return cache
    const raw = await readFile(file, 'utf8').catch(() => null)
    if (raw === null) {
      cache = {}
      return cache
    }
    try {
      const parsed = parseAgentAppearanceMap(JSON.parse(raw))
      if (typeof parsed === 'string') {
        console.error(`agent-appearance: ignoring ${file}: ${parsed}`)
        cache = {}
        return cache
      }
      cache = parsed
      return cache
    } catch {
      console.error(`agent-appearance: ignoring ${file}: not JSON`)
      cache = {}
      return cache
    }
  }

  async function write(map: AgentAppearanceMap): Promise<AgentAppearanceMap> {
    await mkdir(dirname(file), { recursive: true, mode: 0o700 })
    const temp = `${file}.${process.pid}.tmp`
    await writeFile(temp, `${JSON.stringify({ agents: map }, null, 2)}\n`, { mode: 0o600 })
    await rename(temp, file)
    cache = map
    return cache
  }

  return {
    load: read,
    async set(agentId, override) {
      const current = await read()
      if (override === null || Object.keys(override).length === 0) {
        return write(omit(current, agentId))
      }
      return write({ ...current, [agentId]: override })
    },
  }
}

function omit(map: AgentAppearanceMap, agentId: string): AgentAppearanceMap {
  if (!(agentId in map)) return map
  return Object.fromEntries(Object.entries(map).filter(([id]) => id !== agentId))
}
