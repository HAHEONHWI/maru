/** Local Maru group metadata (spec 0018 phase 3). Gateway holds the session + label. */

import {
  groupSessionKey,
  normalizeGroupMembers,
  slugifyGroupName,
  type BotGroup,
} from '../../shared/groups'

export const BOT_GROUPS_KEY = 'maru.bot-groups'

type Listener = () => void

const listeners = new Set<Listener>()
let cached: BotGroup[] | null = null

function isGroup(value: unknown): value is BotGroup {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return (
    typeof row.id === 'string' &&
    typeof row.name === 'string' &&
    typeof row.coordinatorId === 'string' &&
    Array.isArray(row.memberIds) &&
    row.memberIds.every((id) => typeof id === 'string') &&
    typeof row.sessionKey === 'string' &&
    typeof row.createdAt === 'number' &&
    typeof row.updatedAt === 'number'
  )
}

function read(): BotGroup[] {
  try {
    const raw = window.localStorage.getItem(BOT_GROUPS_KEY)
    if (raw == null || raw === '') return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isGroup)
  } catch {
    return []
  }
}

function emit(): void {
  for (const listener of listeners) listener()
}

export function loadBotGroups(): BotGroup[] {
  if (cached === null) cached = read()
  return cached
}

export function saveBotGroups(groups: readonly BotGroup[]): void {
  cached = [...groups]
  try {
    window.localStorage.setItem(BOT_GROUPS_KEY, JSON.stringify(cached))
  } catch {
    // Storage can be unavailable; groups still apply for this session.
  }
  emit()
}

export function getBotGroup(id: string): BotGroup | undefined {
  return loadBotGroups().find((group) => group.id === id)
}

export function getBotGroupBySessionKey(sessionKey: string): BotGroup | undefined {
  return loadBotGroups().find((group) => group.sessionKey === sessionKey)
}

function uniqueSlug(base: string, existing: readonly BotGroup[]): string {
  if (!existing.some((group) => group.id === base)) return base
  for (let n = 2; n < 1000; n += 1) {
    const candidate = `${base}-${String(n)}`
    if (!existing.some((group) => group.id === candidate)) return candidate
  }
  return `${base}-${String(Date.now())}`
}

export type CreateBotGroupInput = {
  name: string
  coordinatorId: string
  memberIds: readonly string[]
  now?: number
}

export function createBotGroup(input: CreateBotGroupInput): BotGroup | null {
  const members = normalizeGroupMembers(input.coordinatorId, input.memberIds)
  if (!members) return null
  const name = input.name.trim()
  if (!name) return null
  const existing = loadBotGroups()
  const id = uniqueSlug(slugifyGroupName(name), existing)
  const now = input.now ?? Date.now()
  const group: BotGroup = {
    id,
    name,
    coordinatorId: input.coordinatorId,
    memberIds: members,
    sessionKey: groupSessionKey(input.coordinatorId, id),
    createdAt: now,
    updatedAt: now,
  }
  saveBotGroups([...existing, group])
  return group
}

export function updateBotGroup(
  id: string,
  patch: { name?: string; memberIds?: readonly string[] },
  now = Date.now(),
): BotGroup | null {
  const groups = loadBotGroups()
  const index = groups.findIndex((group) => group.id === id)
  const current = groups[index]
  if (!current) return null
  const name = patch.name?.trim() ?? current.name
  if (!name) return null
  const memberIds = patch.memberIds
    ? normalizeGroupMembers(current.coordinatorId, patch.memberIds)
    : current.memberIds
  if (!memberIds) return null
  const next: BotGroup = { ...current, name, memberIds, updatedAt: now }
  const copy = [...groups]
  copy[index] = next
  saveBotGroups(copy)
  return next
}

export function deleteBotGroup(id: string): void {
  saveBotGroups(loadBotGroups().filter((group) => group.id !== id))
}

export function subscribeBotGroups(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Test helper. */
export function resetBotGroupsCache(): void {
  cached = null
}
