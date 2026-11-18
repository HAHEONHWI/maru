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
  const clipboard = { writeText: vi.fn() }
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
  it('writes text through main clipboard', async () => {
    const t = setup()
    try {
      await t.invoke(CLIPBOARD_CHANNELS.writeText, t.webContents, 'hello')
      expect(t.clipboard.writeText).toHaveBeenCalledWith('hello')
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
      expect(t.clipboard.writeText).not.toHaveBeenCalled()
    } finally {
      t.stop()
    }
  })
})
