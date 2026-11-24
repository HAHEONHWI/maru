import { readFile } from 'node:fs/promises'
import type { IpcMain } from 'electron'
import {
  ARTIFACT_IPC_CHANNELS,
  isArtifactMediaId,
  resolveArtifactFile,
  type ArtifactSaveFolderResult,
} from '../shared/artifacts'
import { artifactBundle } from './artifactFiles'
import { zipStore } from './artifactZip'

type IpcMainLike = Pick<IpcMain, 'handle' | 'removeHandler'>

export type ArtifactFolderSaveDeps = {
  ipc: IpcMainLike
  getWindow: () => { isDestroyed(): boolean; webContents?: unknown } | null
  resolve: (mediaId: string) => Promise<string | null | { error: string }>
  chooseSavePath?: (name: string) => Promise<string | null>
  writeFile?: (path: string, bytes: Uint8Array) => Promise<void>
  readFile?: (path: string) => Promise<Uint8Array>
}

function fromAppWindow(getWindow: ArtifactFolderSaveDeps['getWindow'], sender: unknown): boolean {
  const window = getWindow()
  if (window && !window.isDestroyed() && sender === window.webContents) return true
  try {
    return (sender as { getType?: () => string }).getType?.() === 'window'
  } catch {
    return false
  }
}

function suggestedName(raw: unknown): string {
  const source = typeof raw === 'string' ? (raw.split(/[/\\]/).pop() ?? '') : ''
  let cleaned = ''
  for (let index = 0; index < source.length && cleaned.length < 80; index += 1) {
    const code = source.charCodeAt(index)
    const char = source[index] ?? ''
    if (code <= 0x1f || code === 0x7f || '<>:"|?*'.includes(char)) continue
    cleaned += char
  }
  const name = cleaned.trim() || 'page'
  return name.toLowerCase().endsWith('.zip') ? name : `${name}.zip`
}

/** Saves the folder registered for an entry media id. A page that is not a folder is skipped. */
export function registerArtifactFolderSave(deps: ArtifactFolderSaveDeps): () => void {
  const read = deps.readFile ?? readFile
  deps.ipc.handle(
    ARTIFACT_IPC_CHANNELS.saveFolder,
    async (event, mediaId: unknown, name: unknown): Promise<ArtifactSaveFolderResult> => {
      if (!fromAppWindow(deps.getWindow, event.sender)) return { ok: false, error: 'Not allowed.' }
      if (!isArtifactMediaId(mediaId)) return { ok: false, error: 'Unknown page.' }
      const bundle = artifactBundle(mediaId)
      if (!bundle) return { ok: false, skipped: true }
      if (!deps.chooseSavePath || !deps.writeFile)
        return { ok: false, error: 'Save is not available.' }
      let destination: string | null
      try {
        destination = await deps.chooseSavePath(suggestedName(name))
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
      if (!destination) return { ok: true }
      const entries: { path: string; bytes: Uint8Array }[] = []
      const ordered = [...bundle].sort((left, right) =>
        left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
      )
      try {
        for (const file of ordered) {
          const located = await resolveArtifactFile(deps.resolve, file.mediaId)
          if (!('path' in located)) return { ok: false, error: located.error }
          entries.push({ path: file.path, bytes: new Uint8Array(await read(located.path)) })
        }
        await deps.writeFile(destination, zipStore(entries))
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
      return { ok: true }
    },
  )
  return () => deps.ipc.removeHandler(ARTIFACT_IPC_CHANNELS.saveFolder)
}
