import { realpathSync } from 'node:fs'
import type { IpcMain } from 'electron'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_FILE_CHANNELS } from '../../shared/local-files'
import { registerLocalFilesIpc } from './ipc'

type Handler = (event: { sender: { getType(): string } }, ...args: unknown[]) => unknown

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
  const { rm } = await import('node:fs/promises')
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('registerLocalFilesIpc', () => {
  it('opens and reveals only absolute existing files from an app window', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'maru-local-ipc-'))
    dirs.push(dir)
    const file = join(dir, 'a.txt')
    await writeFile(file, 'x')

    const openPath = vi.fn(async (_path: string) => '')
    const showItemInFolder = vi.fn((_path: string) => {})
    const { ipc, handlers } = fakeIpc()
    const stop = registerLocalFilesIpc({
      ipc,
      getWindow: () => null,
      openPath,
      showItemInFolder,
    })

    const event = { sender: { getType: () => 'window' } }
    const open = handlers.get(LOCAL_FILE_CHANNELS.open)
    const reveal = handlers.get(LOCAL_FILE_CHANNELS.reveal)
    expect(open).toBeTruthy()
    expect(reveal).toBeTruthy()

    await expect(open?.(event, file)).resolves.toEqual({ ok: true })
    // macOS tmpdir is a symlink; accept either spelling of the same file.
    expect(realpathSync(String(openPath.mock.calls[0]?.[0]))).toBe(realpathSync(file))

    await expect(open?.(event, 'relative.txt')).resolves.toEqual({
      ok: false,
      error: 'Path must be an absolute local file path.',
    })

    await expect(reveal?.(event, file)).resolves.toBe(true)
    expect(realpathSync(String(showItemInFolder.mock.calls[0]?.[0]))).toBe(realpathSync(file))

    await expect(reveal?.(event, 'nope')).resolves.toBe(false)
    stop()
  })

  it('opens Gateway inbound media from the cache file main downloaded', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'maru-local-ipc-'))
    dirs.push(dir)
    const cached = join(dir, 'abc.png')
    await writeFile(cached, 'png')
    const openPath = vi.fn(async (_path: string) => '')
    const gatewayMedia = vi.fn(async (ref: string) =>
      ref.endsWith('ok.png')
        ? { ok: true as const, path: cached }
        : { ok: false as const, error: 'The Gateway answered 404.' },
    )
    const { ipc, handlers } = fakeIpc()
    const stop = registerLocalFilesIpc({
      ipc,
      getWindow: () => null,
      openPath,
      showItemInFolder: vi.fn(),
      gatewayMedia,
    })
    const event = { sender: { getType: () => 'window' } }
    const open = handlers.get(LOCAL_FILE_CHANNELS.open)

    await expect(open?.(event, 'media://inbound/ok.png')).resolves.toEqual({ ok: true })
    expect(realpathSync(String(openPath.mock.calls[0]?.[0]))).toBe(realpathSync(cached))
    await expect(open?.(event, 'media://inbound/gone.png')).resolves.toEqual({
      ok: false,
      error: 'The Gateway answered 404.',
    })
    expect(gatewayMedia).toHaveBeenCalledTimes(2)
    stop()
  })

  it('saves a copy of Gateway media where the user picks', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'maru-local-ipc-'))
    dirs.push(dir)
    const cached = join(dir, 'abc.pdf')
    await writeFile(cached, 'pdf')
    const target = join(dir, 'report.pdf')
    const chooseSavePath = vi.fn(async (_name: string) => target as string | null)
    const { ipc, handlers } = fakeIpc()
    const stop = registerLocalFilesIpc({
      ipc,
      getWindow: () => null,
      openPath: vi.fn(),
      showItemInFolder: vi.fn(),
      chooseSavePath,
      gatewayMedia: async () => ({ ok: true as const, path: cached }),
    })
    const event = { sender: { getType: () => 'window' } }
    const save = handlers.get(LOCAL_FILE_CHANNELS.save)
    const ref = '/__openclaw__/assistant-media?source=notes%2Freport.pdf'

    await expect(save?.(event, ref, 'report.pdf')).resolves.toEqual({ ok: true })
    expect(chooseSavePath).toHaveBeenCalledWith('report.pdf')
    expect(await readFile(target, 'utf8')).toBe('pdf')

    chooseSavePath.mockResolvedValueOnce(null)
    await expect(save?.(event, ref, 'report.pdf')).resolves.toEqual({ ok: true })
    stop()
  })

  it('fetches bot-sent media through the Gateway instead of reading this disk', async () => {
    const gatewayMedia = vi.fn(async (_ref: string) => ({
      ok: false as const,
      error: 'The Gateway answered 404.',
    }))
    const openPath = vi.fn(async (_path: string) => '')
    const { ipc, handlers } = fakeIpc()
    const stop = registerLocalFilesIpc({
      ipc,
      getWindow: () => null,
      openPath,
      showItemInFolder: vi.fn(),
      gatewayMedia,
    })
    const event = { sender: { getType: () => 'window' } }
    const open = handlers.get(LOCAL_FILE_CHANNELS.open)
    const outgoing = '/api/chat/media/outgoing/agent%3Atest-box%3Amain/0001/full'
    const directive = '/__openclaw__/assistant-media?source=%2Fhome%2Ftest%2Fa.png'

    await open?.(event, outgoing)
    await open?.(event, directive)
    expect(gatewayMedia.mock.calls.map(([ref]) => ref)).toEqual([outgoing, directive])
    expect(openPath).not.toHaveBeenCalled()
    stop()
  })
})
