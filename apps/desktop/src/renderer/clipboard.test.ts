/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { writeClipboardText } from './clipboard'

afterEach(() => {
  Reflect.deleteProperty(window, 'maru')
})

describe('writeClipboardText', () => {
  it('invokes the preload clipboard bridge', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(window, 'maru', {
      configurable: true,
      value: { clipboard: { writeText } },
    })
    await writeClipboardText('paste me')
    expect(writeText).toHaveBeenCalledWith('paste me')
  })

  it('rejects when the bridge is missing', async () => {
    await expect(writeClipboardText('x')).rejects.toThrow('Clipboard is unavailable.')
  })
})
