/** Local Maru group metadata (spec 0018 phase 3). Gateway holds the session + label. */

import {
  groupSessionKey,
  isBotGroup,
  normalizeGroupMembers,
  slugifyGroupName,
  type BotGroup,
} from '../../shared/groups'

export const BOT_GROUPS_KEY = 'maru.bot-groups'

type Listener = () => void

const listeners = new Set<Listener>()
let cached: BotGroup[] | null = null
let teams: BotGroup[] = []
let listed: BotGroup[] | null = null
let serverWrite: ((groups: BotGroup[]) => void) | null = null
/** Group ids whose Gateway session write is still in flight (spec 0023 pending dim). */
let pending: ReadonlySet<string> = new Set()

function read(): BotGroup[] {
  try {
    const raw = window.localStorage.getItem(BOT_GROUPS_KEY)
    if (raw == null || raw === '') return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isBotGroup)
  } catch {
    return []
  }
}

function emit(): void {
  listed = null
  for (const listener of listeners) listener()
}

function gatewayGroups(): BotGroup[] {
  if (cached === null) cached = read()
  return cached
}

export function loadBotGroups(): BotGroup[] {
  if (listed === null) {
    const own = gatewayGroups()
    listed =
      teams.length === 0
        ? own
        : [
            ...own.filter((group) => !teams.some((team) => team.sessionKey === group.sessionKey)),
            ...teams,
          ]
  }
  return listed
}

export function followServerTeams(next: readonly BotGroup[]): void {
  if (JSON.stringify(next) === JSON.stringify(teams)) return
  teams = [...next]
  emit()
}

export function localBotGroups(): BotGroup[] {
  return read()
}

export function followServerGroups(
  groups: readonly BotGroup[],
  write: (groups: BotGroup[]) => void,
): void {
  serverWrite = write
  cached = [...groups]
  emit()
}

export function followLocalGroups(): void {
  if (serverWrite === null) return
  serverWrite = null
  cached = read()
  emit()
}

export function saveBotGroups(groups: readonly BotGroup[]): void {
  cached = groups.filter((group) => !group.backend)
  if (serverWrite) {
    serverWrite(cached)
    emit()
    return
  }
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
  setBotGroupPending(id, false)
  saveBotGroups(loadBotGroups().filter((group) => group.id !== id))
}

/** Put a deleted group back (rollback). No-op when the id is already present. */
export function restoreBotGroup(group: BotGroup): void {
  const existing = loadBotGroups()
  if (existing.some((row) => row.id === group.id)) return
  saveBotGroups([...existing, group].sort((a, b) => a.createdAt - b.createdAt))
}

/** Stable snapshot for `useSyncExternalStore`; replaced on every change. */
export function loadPendingBotGroups(): ReadonlySet<string> {
  return pending
}

export function setBotGroupPending(id: string, isPending: boolean): void {
  if (pending.has(id) === isPending) return
  const next = new Set(pending)
  if (isPending) next.add(id)
  else next.delete(id)
  pending = next
  emit()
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
  teams = []
  listed = null
  serverWrite = null
  pending = new Set()
}
