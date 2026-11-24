import type { IpcMain } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ARTIFACT_IPC_CHANNELS, type ArtifactSaveFolderResult } from '../shared/artifacts'
import { clearArtifactBundles, noteArtifactAttachment } from './artifactFiles'
import { registerArtifactIpc } from './artifactIpc'
import { zipStore } from './artifactZip'

type Handler = (event: { sender: { getType(): string } }, ...args: unknown[]) => unknown

const ENTRY = 'a'.repeat(64)
const SCRIPT = 'b'.repeat(64)
const event = { sender: { getType: () => 'window' } }

function fakeIpc() {
  const handlers = new Map<string, Handler>()
  const ipc = {
    handle: (channel: string, handler: Handler) => {
      handlers.set(channel, handler)
    },
    removeHandler: (channel: string) => {
      handlers.delete(channel)
    },
  } as unknown as Pick<IpcMain, 'handle' | 'removeHandler'>
  return { handlers, ipc }
}

afterEach(() => {
  clearArtifactBundles()
})

function remember(): void {
  noteArtifactAttachment(
    ENTRY,
    [
      { path: 'index.html', mediaId: ENTRY, mimeType: 'text/html', size: 3 },
      { path: 'app.js', mediaId: SCRIPT, mimeType: 'text/javascript', size: 1 },
    ],
    1,
  )
}

describe('artifacts:save-folder', () => {
  it('skips a page that is not a folder', async () => {
    const { ipc, handlers } = fakeIpc()
    registerArtifactIpc({ ipc, getWindow: () => null, resolve: async () => null })
    const save = handlers.get(ARTIFACT_IPC_CHANNELS.saveFolder)
    await expect(save?.(event, ENTRY, 'page.zip')).resolves.toEqual({ ok: false, skipped: true })
  })

  it('writes a zip of the folder and treats a cancelled dialog as success', async () => {
    remember()
    const bytes: Record<string, Uint8Array> = {
      [ENTRY]: new TextEncoder().encode('<p>'),
      [SCRIPT]: new TextEncoder().encode('1'),
    }
    const written: Uint8Array[] = []
    let suggested = ''
    const { ipc, handlers } = fakeIpc()
    registerArtifactIpc({
      ipc,
      getWindow: () => null,
      resolve: async (id) => (bytes[id] ? id : null),
      readFile: async (id) => bytes[id] ?? new Uint8Array(),
      chooseSavePath: async (name) => {
        suggested = name
        return '/chosen/board.zip'
      },
      writeFile: async (_path, body) => {
        written.push(body)
      },
    })
    const save = handlers.get(ARTIFACT_IPC_CHANNELS.saveFolder)
    const saved = (await save?.(event, ENTRY, '../Board.zip')) as ArtifactSaveFolderResult
    expect(saved).toEqual({ ok: true })
    expect(suggested).toBe('Board.zip')
    expect(written).toHaveLength(1)
    const zip = written[0]
    if (!zip) throw new Error('missing zip')
    expect(zip).toEqual(
      zipStore([
        { path: 'app.js', bytes: bytes[SCRIPT] ?? new Uint8Array() },
        { path: 'index.html', bytes: bytes[ENTRY] ?? new Uint8Array() },
      ]),
    )

    const cancelled = vi.fn(async () => {
      throw new Error('should not write')
    })
    const again = fakeIpc()
    registerArtifactIpc({
      ipc: again.ipc,
      getWindow: () => null,
      resolve: async (id) => (bytes[id] ? id : null),
      readFile: async (id) => bytes[id] ?? new Uint8Array(),
      chooseSavePath: async () => null,
      writeFile: cancelled,
    })
    await expect(
      again.handlers.get(ARTIFACT_IPC_CHANNELS.saveFolder)?.(event, ENTRY, 'Board.zip'),
    ).resolves.toEqual({
      ok: true,
    })
    expect(cancelled).not.toHaveBeenCalled()
  })

  it('refuses a sender that is not the app window', async () => {
    remember()
    const { ipc, handlers } = fakeIpc()
    registerArtifactIpc({
      ipc,
      getWindow: () => null,
      resolve: async () => null,
      chooseSavePath: async () => '/chosen/board.zip',
      writeFile: async () => undefined,
    })
    const guest = { sender: { getType: () => 'webview' } }
    await expect(
      handlers.get(ARTIFACT_IPC_CHANNELS.saveFolder)?.(guest, ENTRY, 'Board.zip'),
    ).resolves.toEqual({
      ok: false,
      error: 'Not allowed.',
    })
  })
})
