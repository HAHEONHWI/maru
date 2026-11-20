import type { IpcRenderer } from 'electron'
import { MEMORY_CHANNELS, type MemoryApi } from '../shared/memory'

export function createMemoryApi(ipcRenderer: Pick<IpcRenderer, 'invoke'>): MemoryApi {
  return {
    load: (agentId) => ipcRenderer.invoke(MEMORY_CHANNELS.load, agentId),
    save: (input) => ipcRenderer.invoke(MEMORY_CHANNELS.save, input),
    listByType: (agentId, type) => ipcRenderer.invoke(MEMORY_CHANNELS.listByType, agentId, type),
    read: (agentId, name) => ipcRenderer.invoke(MEMORY_CHANNELS.read, agentId, name),
    deleteItem: (input) => ipcRenderer.invoke(MEMORY_CHANNELS.deleteItem, input),
    deleteType: (input) => ipcRenderer.invoke(MEMORY_CHANNELS.deleteType, input),
    migrate: (agentId) => ipcRenderer.invoke(MEMORY_CHANNELS.migrate, agentId),
    assessLoading: (agentId, activeTask) =>
      ipcRenderer.invoke(MEMORY_CHANNELS.assessLoading, agentId, activeTask ?? null),
  }
}
