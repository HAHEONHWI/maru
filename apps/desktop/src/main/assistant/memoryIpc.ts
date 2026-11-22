import type { IpcMain } from 'electron'
import {
  MEMORY_CHANNELS,
  type MemoryApi,
  type MemoryDeleteInput,
  type MemoryDeleteTypeInput,
  type MemorySaveInput,
  type MemoryType,
} from '../../shared/memory'

const MEMORY_TYPES = new Set<MemoryType>([
  'profile',
  'facts',
  'episodic',
  'site',
  'work',
  'artifacts-code',
  'artifacts-logs',
  'artifacts-cache',
  'history',
  'shared',
])

function isMemoryType(value: unknown): value is MemoryType {
  return typeof value === 'string' && MEMORY_TYPES.has(value as MemoryType)
}

function isAgentId(value: unknown): value is string {
  return typeof value === 'string' && value !== ''
}

function parseMemorySave(raw: unknown): MemorySaveInput | null {
  if (typeof raw !== 'object' || raw === null) return null
  const value = raw as Record<string, unknown>
  if (!isAgentId(value.agentId)) return null
  if (typeof value.name !== 'string' || value.name === '') return null
  if (typeof value.content !== 'string') return null
  if (value.expectedHash !== null && typeof value.expectedHash !== 'string') return null
  return {
    agentId: value.agentId,
    name: value.name,
    content: value.content,
    expectedHash: value.expectedHash,
  }
}

function parseMemoryDeleteItem(raw: unknown): MemoryDeleteInput | null {
  if (typeof raw !== 'object' || raw === null) return null
  const value = raw as Record<string, unknown>
  if (!isAgentId(value.agentId)) return null
  if (typeof value.name !== 'string' || value.name === '') return null
  if (value.expectedHash !== null && typeof value.expectedHash !== 'string') return null
  return {
    agentId: value.agentId,
    name: value.name,
    expectedHash: value.expectedHash,
    mode: 'clear',
  }
}

function parseMemoryDeleteType(raw: unknown): MemoryDeleteTypeInput | null {
  if (typeof raw !== 'object' || raw === null) return null
  const value = raw as Record<string, unknown>
  if (!isAgentId(value.agentId)) return null
  if (!isMemoryType(value.type)) return null
  return { agentId: value.agentId, type: value.type }
}

function parseActiveTask(raw: unknown): { briefName: string; decisionsName: string } | null {
  if (typeof raw !== 'object' || raw === null) return null
  const value = raw as Record<string, unknown>
  if (typeof value.briefName !== 'string' || value.briefName === '') return null
  if (typeof value.decisionsName !== 'string' || value.decisionsName === '') return null
  return { briefName: value.briefName, decisionsName: value.decisionsName }
}

export function registerMemoryIpc(ipc: Pick<IpcMain, 'handle'>, memory: MemoryApi) {
  ipc.handle(MEMORY_CHANNELS.load, (_event, agentId: unknown) => {
    if (!isAgentId(agentId)) return { error: 'Select an agent to view memory.' }
    return memory.load(agentId)
  })
  ipc.handle(MEMORY_CHANNELS.save, (_event, raw: unknown) => {
    const input = parseMemorySave(raw)
    if (!input) return { ok: false, code: 'error', reason: 'Invalid memory save request' }
    return memory.save(input)
  })
  ipc.handle(MEMORY_CHANNELS.listByType, (_event, agentId: unknown, type: unknown) => {
    if (!isAgentId(agentId)) return { error: 'Select an agent to view memory.' }
    if (!isMemoryType(type)) return { error: 'Unknown memory type.' }
    return memory.listByType(agentId, type)
  })
  ipc.handle(MEMORY_CHANNELS.read, (_event, agentId: unknown, name: unknown) => {
    if (!isAgentId(agentId)) return { error: 'Select an agent to view memory.' }
    if (typeof name !== 'string' || name === '') return { error: 'Missing memory file name.' }
    return memory.read(agentId, name)
  })
  ipc.handle(MEMORY_CHANNELS.deleteItem, (_event, raw: unknown) => {
    const input = parseMemoryDeleteItem(raw)
    if (!input) return { ok: false, code: 'error', reason: 'Invalid memory delete request' }
    return memory.deleteItem(input)
  })
  ipc.handle(MEMORY_CHANNELS.deleteType, (_event, raw: unknown) => {
    const input = parseMemoryDeleteType(raw)
    if (!input) return { ok: false, code: 'error', reason: 'Invalid memory delete-type request' }
    return memory.deleteType(input)
  })
  ipc.handle(MEMORY_CHANNELS.migrate, (_event, agentId: unknown) => {
    if (!isAgentId(agentId)) return { error: 'Select an agent to migrate memory.' }
    return memory.migrate(agentId)
  })
  ipc.handle(MEMORY_CHANNELS.assessLoading, (_event, agentId: unknown, activeTask: unknown) => {
    if (!isAgentId(agentId)) return { error: 'Select an agent to assess memory loading.' }
    return memory.assessLoading(agentId, parseActiveTask(activeTask))
  })
}
