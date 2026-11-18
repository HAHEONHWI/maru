/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readClipboardText, writeClipboardText } from './clipboard'

afterEach(() => {
  Reflect.deleteProperty(window, 'maru')
})

describe('clipboard bridge helpers', () => {
  it('writes and reads through the preload clipboard bridge', async () => {
    const writeText = vi.fn(async () => undefined)
    const readText = vi.fn(async () => 'from-main')
    Object.defineProperty(window, 'maru', {
      configurable: true,
      value: { clipboard: { writeText, readText } },
    })
    await writeClipboardText('paste me')
    expect(writeText).toHaveBeenCalledWith('paste me')
    await expect(readClipboardText()).resolves.toBe('from-main')
  })

  it('rejects when the bridge is missing', async () => {
    await expect(writeClipboardText('x')).rejects.toThrow('Clipboard is unavailable.')
    await expect(readClipboardText()).rejects.toThrow('Clipboard is unavailable.')
  })
})
