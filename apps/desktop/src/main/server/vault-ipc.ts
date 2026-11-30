import type { IpcMain } from 'electron'
import {
  parseVaultUse,
  parseVaultWrite,
  VAULT_CHANNELS,
  type VaultApi,
  type VaultResult,
} from '../../shared/vault'

type IpcMainLike = Pick<IpcMain, 'handle' | 'removeHandler'>

function invalid(what: string): VaultResult<never> {
  return { ok: false, code: 'failed', error: `Invalid ${what}.` }
}

function fromWindow(sender: unknown): boolean {
  try {
    return (sender as { getType?: () => string }).getType?.() === 'window'
  } catch {
    return false
  }
}

function text(raw: unknown): string | null {
  return typeof raw === 'string' ? raw : null
}

export function registerVaultIpc({
  ipc,
  service,
}: {
  ipc: IpcMainLike
  service: VaultApi
}): () => void {
  ipc.handle(VAULT_CHANNELS.status, () => service.status())
  ipc.handle(VAULT_CHANNELS.use, (event, raw: unknown) => {
    if (!fromWindow(event.sender)) return invalid('sender')
    const input = parseVaultUse(raw)
    return input ? service.use(input) : invalid('vault folder')
  })
  ipc.handle(VAULT_CHANNELS.list, (_event, raw: unknown) => {
    const folder = text(raw)
    return folder === null ? invalid('folder') : service.list(folder)
  })
  ipc.handle(VAULT_CHANNELS.read, (_event, raw: unknown) => {
    const path = text(raw)
    return path ? service.read(path) : invalid('note path')
  })
  ipc.handle(VAULT_CHANNELS.write, (event, raw: unknown) => {
    if (!fromWindow(event.sender)) return invalid('sender')
    const input = parseVaultWrite(raw)
    return input ? service.write(input) : invalid('note')
  })
  ipc.handle(VAULT_CHANNELS.search, (_event, raw: unknown) => {
    const query = text(raw)?.trim()
    return query ? service.search(query) : invalid('search')
  })
  return () => {
    for (const channel of Object.values(VAULT_CHANNELS)) ipc.removeHandler(channel)
  }
}
