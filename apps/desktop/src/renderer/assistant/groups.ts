import type { BotGroup } from '../../shared/groups'

type Listener = () => void

const listeners = new Set<Listener>()
let seeded: BotGroup[] = []
let teams: BotGroup[] = []
let listed: BotGroup[] | null = null
let pending: ReadonlySet<string> = new Set()

function emit(): void {
  listed = null
  for (const listener of listeners) listener()
}

export function loadBotGroups(): BotGroup[] {
  if (listed === null) {
    const own = seeded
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

export function seedBotGroups(groups: readonly BotGroup[]): void {
  seeded = groups.filter((group) => !group.backend)
  emit()
}

export function getBotGroup(id: string): BotGroup | undefined {
  return loadBotGroups().find((group) => group.id === id)
}

export function getBotGroupBySessionKey(sessionKey: string): BotGroup | undefined {
  return loadBotGroups().find((group) => group.sessionKey === sessionKey)
}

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

export function resetBotGroupsCache(): void {
  seeded = []
  teams = []
  listed = null
  pending = new Set()
}
