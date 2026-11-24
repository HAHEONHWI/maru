import { stat, readFile } from 'node:fs/promises'
import type { BrowserWindow, IpcMain } from 'electron'
import {
  ARTIFACT_IPC_CHANNELS,
  ARTIFACT_TEXT_MAX_BYTES,
  isArtifactMediaId,
  resolveArtifactFile,
  type ArtifactTextResult,
} from '../shared/artifacts'
import { registerArtifactFolderSave, type ArtifactFolderSaveDeps } from './artifactFolderSave'

type IpcMainLike = Pick<IpcMain, 'handle' | 'removeHandler'>

export type ArtifactIpcDeps = {
  ipc: IpcMainLike
  getWindow: () => BrowserWindow | null
  resolve: (mediaId: string) => Promise<string | null | { error: string }>
  readFile?: (path: string) => Promise<Uint8Array>
  sizeOf?: (path: string) => Promise<number>
  chooseSavePath?: ArtifactFolderSaveDeps['chooseSavePath']
  writeFile?: ArtifactFolderSaveDeps['writeFile']
}

function fromAppWindow(getWindow: () => BrowserWindow | null, sender: unknown): boolean {
  const window = getWindow()
  if (window && !window.isDestroyed() && sender === window.webContents) return true
  try {
    return (sender as { getType?: () => string }).getType?.() === 'window'
  } catch {
    return false
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function registerArtifactIpc({
  ipc,
  getWindow,
  resolve,
  readFile: read = readFile,
  sizeOf = async (path) => (await stat(path)).size,
  chooseSavePath,
  writeFile,
}: ArtifactIpcDeps): () => void {
  ipc.handle(
    ARTIFACT_IPC_CHANNELS.readText,
    async (event, raw: unknown): Promise<ArtifactTextResult> => {
      if (!fromAppWindow(getWindow, event.sender)) return { ok: false, error: 'Not allowed.' }
      if (!isArtifactMediaId(raw)) return { ok: false, error: 'Unknown page.' }
      const located = await resolveArtifactFile(resolve, raw)
      if (!('path' in located)) return { ok: false, error: located.error }
      const path = located.path
      let size: number
      try {
        size = await sizeOf(path)
      } catch {
        return { ok: false, error: 'This page could not be loaded.' }
      }
      if (size > ARTIFACT_TEXT_MAX_BYTES) {
        return { ok: false, error: 'This file is too large to copy (5 MB at most).' }
      }
      try {
        const bytes = new Uint8Array(await read(path))
        if (bytes.byteLength > ARTIFACT_TEXT_MAX_BYTES) {
          return { ok: false, error: 'This file is too large to copy (5 MB at most).' }
        }
        return { ok: true, text: new TextDecoder().decode(bytes) }
      } catch (error) {
        return { ok: false, error: messageOf(error) }
      }
    },
  )

  const stopSave = registerArtifactFolderSave({
    ipc,
    getWindow,
    resolve,
    readFile: read,
    ...(chooseSavePath ? { chooseSavePath } : {}),
    ...(writeFile ? { writeFile } : {}),
  })

  return () => {
    ipc.removeHandler(ARTIFACT_IPC_CHANNELS.readText)
    stopSave()
  }
}
