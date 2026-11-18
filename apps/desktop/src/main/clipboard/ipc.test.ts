import type { BrowserWindow, IpcMain } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { CLIPBOARD_CHANNELS } from '../../shared/clipboard'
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
  const stop = registerClipboardIpc({
    ipc,
    clipboard,
    getWindow: () => window,
  })

  async function invoke(channel: string, sender: unknown = webContents, ...args: unknown[]) {
    const fn = handlers.get(channel)
    if (!fn) throw new Error(`missing ${channel}`)
    return fn({ sender }, ...args)
  }

  return { stop, invoke, clipboard, webContents }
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
})
