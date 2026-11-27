import type { MemoryItemSummary } from '../../shared/memory'
import {
  MEMORY_TYPE_TABS,
  formatBytes,
  formatUpdatedAt,
  type MemoryHistoryEntry,
} from '../../shared/memory-prefs'

export function pickMemoryAgent(
  agentIds: readonly string[],
  chosen: string,
  current: string | undefined,
): string {
  if (chosen && agentIds.includes(chosen)) return chosen
  if (current && agentIds.includes(current)) return current
  return agentIds[0] ?? ''
}

const HISTORY_VERBS: Record<MemoryHistoryEntry['action'], string> = {
  save: 'Saved',
  clear: 'Cleared',
  migrate: 'Moved',
  undo: 'Undid',
}

export function historyLabel(entry: Pick<MemoryHistoryEntry, 'action' | 'name' | 'type'>): string {
  const verb = HISTORY_VERBS[entry.action]
  if (entry.name === `*:${entry.type}`) {
    const tab = MEMORY_TYPE_TABS.find((candidate) => candidate.id === entry.type)
    return `${verb} all ${tab?.label ?? entry.type}`
  }
  return `${verb} ${entry.name}`
}

export function itemDetail(
  item: Pick<MemoryItemSummary, 'missing' | 'size' | 'updatedAtMs'>,
): string {
  if (item.missing) return 'Not created yet'
  return `${formatBytes(item.size)} · ${formatUpdatedAt(item.updatedAtMs)}`
}
