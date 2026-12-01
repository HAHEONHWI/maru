import { useEffect } from 'react'
import { isBotGroup, type BotGroup } from '../../shared/groups'
import type { AssistantStore } from './store'

export const LEGACY_GROUPS_KEY = 'maru.bot-groups'

export function readLegacyGroups(): BotGroup[] {
  try {
    const raw = window.localStorage.getItem(LEGACY_GROUPS_KEY)
    if (raw === null || raw === '') return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(isBotGroup) : []
  } catch {
    return []
  }
}

export function dropLegacyGroups(): void {
  try {
    window.localStorage.removeItem(LEGACY_GROUPS_KEY)
  } catch {} // oxlint-disable-line no-empty
}

export async function migrateLegacyGroups(
  store: AssistantStore,
  read: () => BotGroup[] = readLegacyGroups,
  drop: () => void = dropLegacyGroups,
): Promise<void> {
  const stored = read()
  if (stored.length === 0) {
    drop()
    return
  }
  const known = new Set((store.getState().index.serverTeams ?? []).map((team) => team.id))
  let moved = true
  for (const group of stored) {
    if (known.has(group.id)) continue
    const result = await store.createTeam({
      id: group.id,
      name: group.name,
      coordinatorId: group.coordinatorId,
      memberIds: [...group.memberIds],
    })
    if (!result.ok) moved = false
  }
  if (moved) drop()
}

export function useLegacyGroupsMigration(store: AssistantStore, connected: boolean): void {
  useEffect(() => {
    if (!connected) return
    let done = false
    const check = () => {
      if (done || !store.getState().synced) return
      done = true
      off()
      void migrateLegacyGroups(store)
    }
    const off = store.subscribe(check)
    check()
    return () => {
      done = true
      off()
    }
  }, [store, connected])
}
