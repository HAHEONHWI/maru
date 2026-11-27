import type { MemoryItemSummary } from '../../shared/memory'
import { t, type MessageKey } from '../i18n'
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

const HISTORY_ONE: Record<MemoryHistoryEntry['action'], MessageKey> = {
  save: 'memory.history.save',
  clear: 'memory.history.clear',
  migrate: 'memory.history.migrate',
  undo: 'memory.history.undo',
}

const HISTORY_ALL: Record<MemoryHistoryEntry['action'], MessageKey> = {
  save: 'memory.history.saveAll',
  clear: 'memory.history.clearAll',
  migrate: 'memory.history.migrateAll',
  undo: 'memory.history.undoAll',
}

export function historyLabel(entry: Pick<MemoryHistoryEntry, 'action' | 'name' | 'type'>): string {
  if (entry.name === `*:${entry.type}`) {
    const tab = MEMORY_TYPE_TABS.find((candidate) => candidate.id === entry.type)
    return t(HISTORY_ALL[entry.action], { type: tab ? t(tab.label) : entry.type })
  }
  return t(HISTORY_ONE[entry.action], { name: entry.name })
}

export function itemDetail(
  item: Pick<MemoryItemSummary, 'missing' | 'size' | 'updatedAtMs'>,
): string {
  if (item.missing) return t('memory.notCreated')
  return `${formatBytes(item.size)} · ${formatUpdatedAt(item.updatedAtMs)}`
}
