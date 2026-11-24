import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from 'electron'
import { writeFile } from 'node:fs/promises'
import {
  IMPORT_CHANNELS,
  parseImportRunRequest,
  type ImportPickResult,
  type ImportRunResult,
} from '../../shared/import.js'
import type { ImportService } from './upload.js'

type IpcMainLike = Pick<IpcMain, 'handle' | 'removeHandler'>

export type ImportDialogs = {
  showSaveDialog(options: {
    defaultPath?: string
  }): Promise<{ canceled: boolean; filePath?: string }>
  showOpenDialog(options: {
    properties?: string[]
    filters?: { name: string; extensions: string[] }[]
  }): Promise<{ canceled: boolean; filePaths: string[] }>
}

export type ImportIpcDeps = {
  ipc: IpcMainLike
  service: ImportService
  getWindow: () => BrowserWindow | null
  dialog: ImportDialogs
  writeFile?: (path: string, text: string) => Promise<void>
}

export function registerImportIpc({
  ipc,
  service,
  getWindow,
  dialog,
  writeFile: write = (path, text) => writeFile(path, text, 'utf8'),
}: ImportIpcDeps): () => void {
  const fromWindow = (sender: IpcMainInvokeEvent['sender']): boolean => {
    const window = getWindow()
    if (window !== null && !window.isDestroyed() && sender === window.webContents) return true
    try {
      return sender.getType() === 'window'
    } catch {
      return false
    }
  }

  ipc.handle(IMPORT_CHANNELS.run, (event, id: unknown, raw: unknown): Promise<ImportRunResult> => {
    if (!fromWindow(event.sender)) return Promise.resolve({ ok: false, error: 'Unknown sender.' })
    const request = parseImportRunRequest(raw)
    if (request === null)
      return Promise.resolve({ ok: false, error: 'Import request is not valid.' })
    const progressId = typeof id === 'string' ? id : ''
    return service.run(request, (line) => {
      if (!event.sender.isDestroyed())
        event.sender.send(IMPORT_CHANNELS.progress, { id: progressId, line })
    })
  })

  ipc.handle(IMPORT_CHANNELS.saveSkill, async (event): Promise<ImportPickResult> => {
    if (!fromWindow(event.sender)) return { ok: false, error: 'Unknown sender.' }
    const picked = await dialog.showSaveDialog({ defaultPath: 'SKILL.md' })
    if (picked.canceled || picked.filePath === undefined || picked.filePath.length === 0) {
      return { ok: false, cancelled: true }
    }
    const skill = await service.exportSkillText()
    if (!skill.ok) return skill
    try {
      await write(picked.filePath, skill.text)
    } catch {
      return { ok: false, error: 'Could not save the export skill.' }
    }
    return { ok: true, path: picked.filePath }
  })

  ipc.handle(IMPORT_CHANNELS.pickBundle, (event) => pickFile(event, fromWindow, dialog, 'file'))
  ipc.handle(IMPORT_CHANNELS.pickFolder, (event) => pickFile(event, fromWindow, dialog, 'folder'))

  return () => {
    ipc.removeHandler(IMPORT_CHANNELS.run)
    ipc.removeHandler(IMPORT_CHANNELS.saveSkill)
    ipc.removeHandler(IMPORT_CHANNELS.pickBundle)
    ipc.removeHandler(IMPORT_CHANNELS.pickFolder)
  }
}

async function pickFile(
  event: IpcMainInvokeEvent,
  fromWindow: (sender: IpcMainInvokeEvent['sender']) => boolean,
  dialog: ImportDialogs,
  kind: 'file' | 'folder',
): Promise<ImportPickResult> {
  if (!fromWindow(event.sender)) return { ok: false, error: 'Unknown sender.' }
  const picked = await dialog.showOpenDialog(
    kind === 'file'
      ? { properties: ['openFile'], filters: [{ name: 'Zip', extensions: ['zip'] }] }
      : { properties: ['openDirectory'] },
  )
  if (picked.canceled) return { ok: false, cancelled: true }
  const path = picked.filePaths[0]
  if (path === undefined || path.length === 0) return { ok: false, cancelled: true }
  return { ok: true, path }
}
