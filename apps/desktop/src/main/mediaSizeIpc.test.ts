import type { IpcMain } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { MEDIA_SIZE_CHANNEL } from '../shared/media-size'
import { registerMediaSizeIpc } from './mediaSizeIpc'

type Handler = (event: { sender: unknown }) => Promise<unknown>

function setup(call: () => Promise<{ files: number; bytes: number }>) {
  const handlers = new Map<string, Handler>()
  const ipc = {
    handle: (channel: string, handler: Handler) => handlers.set(channel, handler),
    removeHandler: (channel: string) => handlers.delete(channel),
  } as unknown as Pick<IpcMain, 'handle' | 'removeHandler'>
  const webContents = { id: 1 }
  const stop = registerMediaSizeIpc({
    ipc,
    getWindow: () => ({ isDestroyed: () => false, webContents }),
    call,
  })
  const run = (sender: unknown) => handlers.get(MEDIA_SIZE_CHANNEL)?.({ sender })
  return { run, stop, webContents, handlers }
}

describe('registerMediaSizeIpc', () => {
  it('returns the server size to the app window', async () => {
    const call = vi.fn().mockResolvedValue({ files: 3, bytes: 5_000_000_000 })
    const { run, webContents } = setup(call)
    await expect(run(webContents)).resolves.toEqual({
      ok: true,
      size: { files: 3, bytes: 5_000_000_000 },
    })
  })

  it('refuses another sender without calling the server', async () => {
    const call = vi.fn()
    const { run } = setup(call)
    await expect(run({ id: 2 })).resolves.toEqual({ ok: false })
    expect(call).not.toHaveBeenCalled()
  })

  it('answers a failed call without leaking the reason', async () => {
    const { run, webContents } = setup(() => Promise.reject(new Error('offline at /srv/data')))
    await expect(run(webContents)).resolves.toEqual({ ok: false })
  })

  it('removes the handler on stop', () => {
    const { stop, handlers } = setup(() => Promise.resolve({ files: 0, bytes: 0 }))
    stop()
    expect(handlers.has(MEDIA_SIZE_CHANNEL)).toBe(false)
  })
})
