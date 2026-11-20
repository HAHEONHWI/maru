import type { Bridge } from '@chaeyn/maru-openclaw-bridge'
import { app, ipcMain, Notification, type BrowserWindow } from 'electron'
import { join } from 'node:path'
import {
  APPROVALS_CHANNELS,
  type ApprovalRequest,
  type ApprovalsSnapshot,
} from '../../shared/approvals'
import type { ConnectionConfig, GatewayTarget } from '../connection/config'
import type { DeviceRegistry } from '../connection/device'
import { loadApprovedOperatorScopes, openGatewayBridge } from '../connection/gateway'
import { canFallBackToApprovedScopes } from '../connection/scope-fallback'
import type { DockBadge } from '../dock-badge'
import { INVALID_CONFIG } from '../connection/problem'
import { createServerApprovalsService, type ServerApprovalsSource } from '../server/approvals'
import { createFileAudit } from './audit'
import { keepReopening } from './reopen'
import { createApprovalsService, type ApprovalsBridge, type ApprovalsService } from './service'

const NOTIFICATION_BODY_LIMIT = 120

function unavailableBridge(reason: string): ApprovalsBridge {
  const failed = () => Promise.reject(new Error(reason))
  return {
    status: { kind: 'paused', detailCode: INVALID_CONFIG, reason },
    onStatus: () => () => undefined,
    onApproval: () => () => undefined,
    listApprovals: failed,
    resolveApproval: failed,
  }
}

function openBridge(
  target: GatewayTarget,
  devices: DeviceRegistry,
  scopes?: readonly string[],
): {
  bridge: ApprovalsBridge
  close: () => Promise<void>
} {
  let bridge: Bridge
  try {
    bridge = openGatewayBridge(target, devices, scopes ? { scopes } : undefined)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return { bridge: unavailableBridge(reason), close: () => Promise.resolve() }
  }
  bridge.connect().catch(() => undefined)
  return { bridge, close: () => bridge.close() }
}

function notificationBody(request: ApprovalRequest): string {
  const body = `${request.agentId ?? 'An agent'}: ${request.action}`
  return body.length > NOTIFICATION_BODY_LIMIT
    ? `${body.slice(0, NOTIFICATION_BODY_LIMIT - 1)}…`
    : body
}

export function startApprovals(
  mainWindow: () => BrowserWindow | null,
  connection: ConnectionConfig,
  devices: DeviceRegistry,
  dockBadge: DockBadge,
  serverSource?: ServerApprovalsSource,
): () => Promise<void> {
  const writeAudit = createFileAudit(join(app.getPath('userData'), 'approvals-audit.jsonl'))
  // Electron drops click handlers of notifications that get garbage collected.
  const shown = new Set<Notification>()

  const notify = (request: ApprovalRequest) => {
    const window = mainWindow()
    if (!Notification.isSupported() || window?.isFocused()) return
    const notification = new Notification({
      title: 'Approval needed',
      body: notificationBody(request),
    })
    shown.add(notification)
    notification.on('click', () => {
      shown.delete(notification)
      window?.show()
      window?.focus()
    })
    notification.on('close', () => shown.delete(notification))
    notification.show()
  }

  const server = serverSource
    ? createServerApprovalsService({
        source: serverSource,
        notify,
        log: (message) => console.error(`approvals: ${message}`),
      })
    : undefined

  const merged = (service: ApprovalsService): ApprovalsSnapshot => {
    const gateway = service.snapshot()
    if (!server) return gateway
    const fromServer = server.snapshot()
    return {
      ...gateway,
      pending: [...gateway.pending, ...fromServer.pending],
      server: fromServer.state,
    }
  }

  // After a scope-upgrade pairing-required, the next reopen uses saved scopes.
  let useApprovedScopes = false

  const open = (): {
    bridge: ApprovalsBridge
    service: ApprovalsService
    close: () => Promise<void>
  } => {
    const target = connection.current()
    const approved = loadApprovedOperatorScopes(devices, target.url)
    const scopes = useApprovedScopes && canFallBackToApprovedScopes(approved) ? approved : undefined
    const { bridge, close } = openBridge(target, devices, scopes)
    const offStatus = bridge.onStatus((status) => {
      if (status.kind === 'connected') {
        useApprovedScopes = false
        return
      }
      if (
        status.kind === 'pairing-required' &&
        !useApprovedScopes &&
        canFallBackToApprovedScopes(approved)
      ) {
        useApprovedScopes = true
      }
    })
    const service = createApprovalsService({
      bridge,
      audit: (record) => {
        try {
          writeAudit(record)
        } catch (error) {
          console.error('approvals: audit write failed', error)
        }
      },
      notify,
    })
    const publish = () => {
      const snapshot = merged(service)
      mainWindow()?.webContents.send(APPROVALS_CHANNELS.changed, snapshot)
      dockBadge.set('approvals', snapshot.pending.length)
    }
    service.onChange(publish)
    const offServer = server?.onChange(publish)
    publish()
    return {
      bridge,
      service,
      close: async () => {
        offStatus()
        offServer?.()
        service.dispose()
        await close()
      },
    }
  }

  const links = keepReopening({
    open,
    setTimeout: (callback, ms) => {
      const timer = setTimeout(callback, ms)
      return () => clearTimeout(timer)
    },
    onCloseError: (error) => console.error('approvals: close failed', error),
  })
  const offConfig = connection.onConfigChange(() => links.reopen())

  ipcMain.handle(APPROVALS_CHANNELS.snapshot, () => merged(links.current().service))
  ipcMain.handle(APPROVALS_CHANNELS.resolve, (event, id: unknown, decision: unknown) => {
    if (event.sender !== mainWindow()?.webContents) {
      return { ok: false, reason: 'failed', message: 'Unknown sender.' }
    }
    if (server && typeof id === 'string' && server.has(id)) {
      return decision === 'allow-once' ||
        decision === 'deny' ||
        decision === 'send' ||
        decision === 'discard'
        ? server.resolve(id, decision)
        : { ok: false, reason: 'failed', message: 'Unknown decision.' }
    }
    return links.current().service.resolve(id, decision)
  })

  return async () => {
    offConfig()
    server?.stop()
    ipcMain.removeHandler(APPROVALS_CHANNELS.snapshot)
    ipcMain.removeHandler(APPROVALS_CHANNELS.resolve)
    await links.close()
  }
}
