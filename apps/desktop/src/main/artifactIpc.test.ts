import type { IpcMain } from 'electron'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ARTIFACT_IPC_CHANNELS,
  ARTIFACT_TEXT_MAX_BYTES,
  type ArtifactTextResult,
} from '../shared/artifacts'
import { registerArtifactIpc } from './artifactIpc'

type Handler = (event: { sender: { getType(): string } }, ...args: unknown[]) => unknown

const ID = 'a'.repeat(64)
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

const dirs: string[] = []

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function storedFile(text: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'maru-artifact-ipc-'))
  dirs.push(dir)
  const file = join(dir, 'page.html')
  await writeFile(file, text)
  return file
}

async function readTextOf(
  resolve: (mediaId: string) => Promise<string | null | { error: string }>,
): Promise<ArtifactTextResult> {
  const { ipc, handlers } = fakeIpc()
  registerArtifactIpc({ ipc, getWindow: () => null, resolve })
  const handler = handlers.get(ARTIFACT_IPC_CHANNELS.readText)
  expect(handler).toBeTruthy()
  return (await handler?.(event, ID)) as ArtifactTextResult
}

describe('registerArtifactIpc', () => {
  it('returns the stored file text for a media id', async () => {
    const file = await storedFile('<h1>Report</h1>\n')
    const resolve = vi.fn(async () => file)
    await expect(readTextOf(resolve)).resolves.toEqual({ ok: true, text: '<h1>Report</h1>\n' })
    expect(resolve).toHaveBeenCalledWith(ID)
  })

  it('refuses a file over 5 MB and accepts one just under it', async () => {
    const over = await storedFile('x'.repeat(ARTIFACT_TEXT_MAX_BYTES + 1))
    const under = await storedFile('x'.repeat(ARTIFACT_TEXT_MAX_BYTES - 1))
    await expect(readTextOf(async () => over)).resolves.toEqual({
      ok: false,
      error: 'This file is too large to copy (5 MB at most).',
    })
    const ok = await readTextOf(async () => under)
    expect(ok.ok).toBe(true)
  })

  it('rejects an unknown media id and a page that cannot be found', async () => {
    const { ipc, handlers } = fakeIpc()
    registerArtifactIpc({ ipc, getWindow: () => null, resolve: async () => null })
    const handler = handlers.get(ARTIFACT_IPC_CHANNELS.readText)
    await expect(handler?.(event, '../etc/passwd')).resolves.toEqual({
      ok: false,
      error: 'Unknown page.',
    })
    await expect(readTextOf(async () => null)).resolves.toEqual({
      ok: false,
      error: 'This page could not be loaded.',
    })
    await expect(readTextOf(async () => ({ error: 'no media' }))).resolves.toEqual({
      ok: false,
      error: 'no media',
    })
  })
})
