import type { BrowserWindow, IpcMain } from 'electron'
import { broadcastToWindows } from '../broadcast'
import {
  CONNECTION_CHANNELS,
  gatewayUrlError,
  MARU_SERVER_CHANNELS,
  type MaruServerPairResult,
  type ConnectionDraft,
  type SaveResult,
  type TestResult,
  type TokenChange,
} from '../../shared/connection'
import type { ConnectionConfig, GatewayTarget } from './config'
import type { MaruServerService } from '../server/service'
import type { DeviceRegistry } from './device'
import { loadApprovedOperatorScopes, openGatewayBridge } from './gateway'
import { probeGatewayWithScopeFallback, type ProbeBridge } from './probe'

type IpcMainLike = Pick<IpcMain, 'handle' | 'removeHandler'>

export type ConnectionIpcDeps = {
  ipc: IpcMainLike
  connection: ConnectionConfig
  devices: DeviceRegistry
  maruServer: MaruServerService
  getWindow: () => BrowserWindow | null
  createProbeBridge?: (config: GatewayTarget, opts?: { scopes?: readonly string[] }) => ProbeBridge
  diagnostics?: { copy(): void; openLogs(): Promise<void> }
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
  devices,
  maruServer,
  getWindow,
  createProbeBridge = (config, opts) => openGatewayBridge(config, devices, opts),
  diagnostics,
}: ConnectionIpcDeps): () => void {
  const fromWindow = (sender: unknown) => {
    const window = getWindow()
    if (window !== null && !window.isDestroyed() && sender === window.webContents) return true
    const contents = sender as { getType?: () => string }
    try {
      return contents.getType?.() === 'window'
    } catch {
      return false
    }
  }

  const offView = connection.onViewChange((view) => {
    const main = getWindow()
    broadcastToWindows(
      CONNECTION_CHANNELS.changed,
      [view],
      main && !main.isDestroyed() ? main.webContents : null,
    )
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
    return probeGatewayWithScopeFallback({
      createFull: () => createProbeBridge(config),
      createApproved: (scopes) => createProbeBridge(config, { scopes }),
      approvedScopes: loadApprovedOperatorScopes(devices, config.url),
      deviceId: devices.deviceId,
    })
  })

  const offMaruServer = maruServer.onView((view) => {
    const main = getWindow()
    broadcastToWindows(
      MARU_SERVER_CHANNELS.changed,
      [view],
      main && !main.isDestroyed() ? main.webContents : null,
    )
  })
  ipc.handle(MARU_SERVER_CHANNELS.get, () => maruServer.view())
  ipc.handle(
    MARU_SERVER_CHANNELS.pair,
    async (event, raw: unknown): Promise<MaruServerPairResult> => {
      if (!fromWindow(event.sender)) return { ok: false, error: 'Unknown sender.' }
      const { url, code } = (typeof raw === 'object' && raw !== null ? raw : {}) as {
        url?: unknown
        code?: unknown
      }
      if (typeof url !== 'string' || typeof code !== 'string') {
        return { ok: false, error: 'Enter the server address and the pairing code.' }
      }
      return maruServer.pair({ url, code })
    },
  )
  ipc.handle(MARU_SERVER_CHANNELS.remove, (event) =>
    fromWindow(event.sender) ? maruServer.remove() : maruServer.view(),
  )

  ipc.handle(CONNECTION_CHANNELS.copyDiagnostics, (event) => {
    if (fromWindow(event.sender)) diagnostics?.copy()
  })
  ipc.handle(CONNECTION_CHANNELS.openLogs, async (event) => {
    if (fromWindow(event.sender)) await diagnostics?.openLogs()
  })

  return () => {
    offView()
    offMaruServer()
    for (const channel of [
      MARU_SERVER_CHANNELS.get,
      MARU_SERVER_CHANNELS.pair,
      MARU_SERVER_CHANNELS.remove,
      CONNECTION_CHANNELS.get,
      CONNECTION_CHANNELS.save,
      CONNECTION_CHANNELS.test,
      CONNECTION_CHANNELS.copyDiagnostics,
      CONNECTION_CHANNELS.openLogs,
    ]) {
      ipc.removeHandler(channel)
    }
  }
}
