import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import {
  parseBotAppearanceMap,
  type BotAppearanceMap,
  type BotAppearanceOverride,
} from '../../shared/bot-appearance'

export interface BotAppearanceStore {
  load(): Promise<BotAppearanceMap>
  set(agentId: string, override: BotAppearanceOverride | null): Promise<BotAppearanceMap>
}

export function createBotAppearanceStore(file: string, legacyFile?: string): BotAppearanceStore {
  let cache: BotAppearanceMap | null = null

  async function read(): Promise<BotAppearanceMap> {
    if (cache) return cache
    if (legacyFile) await rename(legacyFile, file).catch(() => null)
    const raw = await readFile(file, 'utf8').catch(() => null)
    if (raw === null) {
      cache = {}
      return cache
    }
    try {
      const parsed = parseBotAppearanceMap(JSON.parse(raw))
      if (typeof parsed === 'string') {
        console.error(`bot-appearance: ignoring ${file}: ${parsed}`)
        cache = {}
        return cache
      }
      cache = parsed
      return cache
    } catch {
      console.error(`bot-appearance: ignoring ${file}: not JSON`)
      cache = {}
      return cache
    }
  }

  async function write(map: BotAppearanceMap): Promise<BotAppearanceMap> {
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

function omit(map: BotAppearanceMap, agentId: string): BotAppearanceMap {
  if (!(agentId in map)) return map
  return Object.fromEntries(Object.entries(map).filter(([id]) => id !== agentId))
}
