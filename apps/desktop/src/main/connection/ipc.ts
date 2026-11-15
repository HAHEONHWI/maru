import { createNodeBridge } from '@chaeyn/maru-openclaw-bridge'
import type { CloudflareAccessCredentials } from '@chaeyn/maru-openclaw-bridge'
import type { BrowserWindow, IpcMain } from 'electron'
import {
  CONNECTION_CHANNELS,
  gatewayUrlError,
  type ConnectionDraft,
  type SaveResult,
  type TestResult,
  type TokenChange,
} from '../../shared/connection'
import type { ConnectionConfig } from './config'
import { probeGateway, type ProbeBridge } from './probe'

type IpcMainLike = Pick<IpcMain, 'handle' | 'removeHandler'>

export type ProbeConfig = {
  url: string
  token: string | undefined
  cloudflareAccess: CloudflareAccessCredentials | undefined
}

export type ConnectionIpcDeps = {
  ipc: IpcMainLike
  connection: ConnectionConfig
  getWindow: () => BrowserWindow | null
  createProbeBridge?: (config: ProbeConfig) => ProbeBridge
}

function parseTokenChange(raw: unknown): TokenChange | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { kind, value } = raw as { kind?: unknown; value?: unknown }
  if (kind === 'keep' || kind === 'clear') return { kind }
  if (kind === 'replace' && typeof value === 'string' && value.trim() !== '') {
    return { kind, value: value.trim() }
  }
  return null
}

export function parseDraft(raw: unknown): ConnectionDraft | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { url, token, cfAccessClientId, cfAccessClientSecret } = raw as {
    url?: unknown
    token?: unknown
    cfAccessClientId?: unknown
    cfAccessClientSecret?: unknown
  }
  const change = parseTokenChange(token)
  if (typeof url !== 'string' || !change) return null
  const clientId =
    cfAccessClientId === undefined ? { kind: 'keep' as const } : parseTokenChange(cfAccessClientId)
  const clientSecret =
    cfAccessClientSecret === undefined
      ? { kind: 'keep' as const }
      : parseTokenChange(cfAccessClientSecret)
  if (!clientId || !clientSecret) return null
  return {
    url: url.trim(),
    token: change,
    cfAccessClientId: clientId,
    cfAccessClientSecret: clientSecret,
  }
}

const INVALID_DRAFT = 'The connection settings are incomplete.'

export function registerConnectionIpc({
  ipc,
  connection,
  getWindow,
  createProbeBridge = ({ url, token, cloudflareAccess }) =>
    createNodeBridge({ url, token, cloudflareAccess }),
}: ConnectionIpcDeps): () => void {
  const fromWindow = (sender: unknown) => {
    const window = getWindow()
    return window !== null && !window.isDestroyed() && sender === window.webContents
  }

  const offView = connection.onViewChange((view) => {
    const window = getWindow()
    if (window && !window.isDestroyed()) window.webContents.send(CONNECTION_CHANNELS.changed, view)
  })

  ipc.handle(CONNECTION_CHANNELS.get, () => connection.view())
  ipc.handle(CONNECTION_CHANNELS.save, async (event, raw: unknown): Promise<SaveResult> => {
    if (!fromWindow(event.sender)) return { ok: false, error: 'Unknown sender.' }
    const draft = parseDraft(raw)
    return draft ? connection.save(draft) : { ok: false, error: INVALID_DRAFT }
  })
  ipc.handle(CONNECTION_CHANNELS.test, async (event, raw: unknown): Promise<TestResult> => {
    if (!fromWindow(event.sender)) return { kind: 'invalid', reason: 'Unknown sender.' }
    const draft = parseDraft(raw)
    if (!draft) return { kind: 'invalid', reason: INVALID_DRAFT }
    const config = connection.draftConfig(draft)
    const urlError = gatewayUrlError(config.url)
    if (urlError) return { kind: 'invalid', reason: urlError }
    return probeGateway(() => createProbeBridge(config))
  })

  return () => {
    offView()
    for (const channel of [
      CONNECTION_CHANNELS.get,
      CONNECTION_CHANNELS.save,
      CONNECTION_CHANNELS.test,
    ]) {
      ipc.removeHandler(channel)
    }
  }
}
