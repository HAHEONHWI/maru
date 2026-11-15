import { createNodeBridge, type Bridge } from '@chaeyn/maru-openclaw-bridge'
import { app, ipcMain, Notification, type BrowserWindow } from 'electron'
import { join } from 'node:path'
import { APPROVALS_CHANNELS, type ApprovalRequest } from '../../shared/approvals'
import { createFileAudit } from './audit'
import { createApprovalsService, type ApprovalsBridge } from './service'

const DEFAULT_GATEWAY_URL = 'ws://127.0.0.1:18789'
const NOTIFICATION_BODY_LIMIT = 120

function unavailableBridge(reason: string): ApprovalsBridge {
  const failed = () => Promise.reject(new Error(reason))
  return {
    status: { kind: 'paused', detailCode: null, reason },
    onStatus: () => () => undefined,
    onApproval: () => () => undefined,
    listApprovals: failed,
    resolveApproval: failed,
  }
}

function openBridge(): { bridge: ApprovalsBridge; close: () => Promise<void> } {
  let bridge: Bridge
  try {
    bridge = createNodeBridge({
      url: process.env['MARU_GATEWAY_URL'] ?? DEFAULT_GATEWAY_URL,
      token: process.env['OPENCLAW_GATEWAY_TOKEN'],
    })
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

export function startApprovals(mainWindow: () => BrowserWindow | null): () => Promise<void> {
  const { bridge, close } = openBridge()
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

  service.onChange((snapshot) => {
    mainWindow()?.webContents.send(APPROVALS_CHANNELS.changed, snapshot)
    app.setBadgeCount(snapshot.pending.length)
  })

  ipcMain.handle(APPROVALS_CHANNELS.snapshot, () => service.snapshot())
  ipcMain.handle(APPROVALS_CHANNELS.resolve, (event, id: unknown, decision: unknown) =>
    event.sender === mainWindow()?.webContents
      ? service.resolve(id, decision)
      : { ok: false, reason: 'failed', message: 'Unknown sender.' },
  )

  return async () => {
    ipcMain.removeHandler(APPROVALS_CHANNELS.snapshot)
    ipcMain.removeHandler(APPROVALS_CHANNELS.resolve)
    service.dispose()
    await close()
  }
}
