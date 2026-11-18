import type { BrowserWindow, IpcMain } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { CLIPBOARD_CHANNELS, CLIPBOARD_MAX_IMAGE_BYTES } from '../../shared/clipboard'
import { registerClipboardIpc } from './ipc'

type Handler = (event: { sender: unknown }, ...args: unknown[]) => unknown

function setup() {
  const handlers = new Map<string, Handler>()
  const ipc = {
    handle: (channel: string, handler: Handler) => handlers.set(channel, handler),
    removeHandler: (channel: string) => handlers.delete(channel),
  } as unknown as Pick<IpcMain, 'handle' | 'removeHandler'>
  const clipboard = {
    writeText: vi.fn(),
    readText: vi.fn(() => 'from-main'),
  } as unknown as Pick<import('electron').Clipboard, 'writeText' | 'readText'> & {
    writeText: ReturnType<typeof vi.fn>
    readText: ReturnType<typeof vi.fn>
  }
  const webContents = { id: 1 }
  const window = {
    isDestroyed: () => false,
    webContents,
  } as unknown as BrowserWindow
  // A fake decoder: bytes that start with 0x89 'P' are an image; anything else is empty.
  const decodeImage = vi.fn((bytes: Buffer) => ({
    isEmpty: () => !(bytes[0] === 0x89 && bytes[1] === 0x50),
    toPNG: () => Buffer.concat([Buffer.from('png:'), bytes]),
  }))
  const writePng = vi.fn(async (_png: Buffer) => undefined)
  const readImageFile = vi.fn(async (raw: string) =>
    raw === '/images/cat.png'
      ? ({ ok: true, bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2]) } as const)
      : ({ ok: false, error: 'File not found.' } as const),
  )
  const stop = registerClipboardIpc({
    ipc,
    clipboard,
    getWindow: () => window,
    decodeImage,
    writePng,
    readImageFile,
  })

  async function invoke(channel: string, sender: unknown = webContents, ...args: unknown[]) {
    const fn = handlers.get(channel)
    if (!fn) throw new Error(`missing ${channel}`)
    return fn({ sender }, ...args)
  }

  return { stop, invoke, clipboard, webContents, decodeImage, writePng, readImageFile }
}

describe('clipboard ipc', () => {
  it('writes and reads text through main clipboard', async () => {
    const t = setup()
    try {
      await t.invoke(CLIPBOARD_CHANNELS.writeText, t.webContents, 'hello')
      expect(t.clipboard.writeText).toHaveBeenCalledWith('hello')
      await expect(t.invoke(CLIPBOARD_CHANNELS.readText, t.webContents)).resolves.toBe('from-main')
      expect(t.clipboard.readText).toHaveBeenCalled()
    } finally {
      t.stop()
    }
  })

  it('rejects unknown senders and invalid payloads', async () => {
    const t = setup()
    try {
      await expect(t.invoke(CLIPBOARD_CHANNELS.writeText, { id: 99 }, 'x')).rejects.toThrow(
        'Unknown sender',
      )
      await expect(t.invoke(CLIPBOARD_CHANNELS.writeText, t.webContents, 12)).rejects.toThrow(
        'Invalid copy',
      )
      await expect(t.invoke(CLIPBOARD_CHANNELS.readText, { id: 99 })).rejects.toThrow(
        'Unknown sender',
      )
      expect(t.clipboard.writeText).not.toHaveBeenCalled()
      expect(t.clipboard.readText).not.toHaveBeenCalled()
    } finally {
      t.stop()
    }
  })

  it('writes image bytes from the renderer as a PNG image, not text', async () => {
    const t = setup()
    try {
      const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 7, 8, 9])
      await t.invoke(CLIPBOARD_CHANNELS.writeImage, t.webContents, { bytes })
      expect(t.decodeImage).toHaveBeenCalledTimes(1)
      expect([...(t.decodeImage.mock.lastCall?.[0] ?? [])]).toEqual([...bytes])
      expect(t.writePng).toHaveBeenCalledTimes(1)
      expect(t.writePng.mock.lastCall?.[0].toString('latin1')).toBe(
        `png:${Buffer.from(bytes).toString('latin1')}`,
      )
      expect(t.clipboard.writeText).not.toHaveBeenCalled()
    } finally {
      t.stop()
    }
  })

  it('reads a local path or Gateway ref in main and copies the full file bytes', async () => {
    const t = setup()
    try {
      await t.invoke(CLIPBOARD_CHANNELS.writeImage, t.webContents, { path: '/images/cat.png' })
      expect(t.readImageFile).toHaveBeenCalledWith('/images/cat.png')
      expect([...(t.decodeImage.mock.lastCall?.[0] ?? [])]).toEqual([0x89, 0x50, 0x4e, 0x47, 1, 2])
      expect(t.writePng).toHaveBeenCalledTimes(1)
      expect(t.clipboard.writeText).not.toHaveBeenCalled()
    } finally {
      t.stop()
    }
  })

  it('rejects non-images, missing files, oversized and malformed payloads', async () => {
    const t = setup()
    try {
      await expect(
        t.invoke(CLIPBOARD_CHANNELS.writeImage, t.webContents, {
          bytes: new TextEncoder().encode('cat.png'),
        }),
      ).rejects.toThrow('Not a supported image')
      await expect(
        t.invoke(CLIPBOARD_CHANNELS.writeImage, t.webContents, { path: '/missing.png' }),
      ).rejects.toThrow('File not found.')
      await expect(
        t.invoke(CLIPBOARD_CHANNELS.writeImage, t.webContents, {
          bytes: new Uint8Array(CLIPBOARD_MAX_IMAGE_BYTES + 1),
        }),
      ).rejects.toThrow('too large')
      await expect(
        t.invoke(CLIPBOARD_CHANNELS.writeImage, t.webContents, 'cat.png'),
      ).rejects.toThrow('Invalid image')
      await expect(
        t.invoke(
          CLIPBOARD_CHANNELS.writeImage,
          { id: 99 },
          { bytes: new Uint8Array([0x89, 0x50]) },
        ),
      ).rejects.toThrow('Unknown sender')
      expect(t.writePng).not.toHaveBeenCalled()
    } finally {
      t.stop()
    }
  })
})
