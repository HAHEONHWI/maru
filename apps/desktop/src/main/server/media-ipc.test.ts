import { describe, expect, it, vi } from 'vitest'
import {
  MEDIA_UPLOAD_CHANNELS,
  PASTE_MAX_BYTES,
  type ServerMediaUpload,
} from '../../shared/media-upload'
import { parseUploadRequest, registerMediaUploadIpc } from './media-ipc'
import type { ServerMedia } from './media'

const ID = '0b6f2c1e-8a4d-4f3b-9c2e-7d1a5e8b3f60'
const STORED = { media: 'a'.repeat(64), name: 'clip.mov', type: 'video/quicktime', size: 900 }

describe('parseUploadRequest', () => {
  it('takes a file on disk by path and pasted bytes up to the paste limit', () => {
    expect(
      parseUploadRequest({
        upload: ID,
        source: { kind: 'path', path: '/srv/clip.mov', mimeType: 'video/quicktime' },
      }),
    ).toEqual({
      ok: true,
      request: {
        upload: ID,
        source: { kind: 'path', path: '/srv/clip.mov', mimeType: 'video/quicktime' },
      },
    })
    const data = new Uint8Array(PASTE_MAX_BYTES)
    expect(
      parseUploadRequest({
        upload: ID,
        source: { kind: 'bytes', name: 'paste.png', mimeType: 'image/png', data },
      }),
    ).toMatchObject({ ok: true, request: { source: { kind: 'bytes', name: 'paste.png' } } })
  })

  it('refuses pasted bytes over the paste limit with the limit in the message', () => {
    const data = new Uint8Array(PASTE_MAX_BYTES + 1)
    expect(
      parseUploadRequest({
        upload: ID,
        source: { kind: 'bytes', name: 'paste.png', mimeType: 'image/png', data },
      }),
    ).toEqual({ ok: false, error: 'paste.png is over the 20 MB limit.' })
  })

  it.each([
    [
      'an id that is not a UUID',
      { upload: 'x', source: { kind: 'path', path: '/a', mimeType: '' } },
    ],
    ['a relative path', { upload: ID, source: { kind: 'path', path: 'a.txt', mimeType: '' } }],
    ['a path with a NUL', { upload: ID, source: { kind: 'path', path: '/a\0b', mimeType: '' } }],
    [
      'a header break in the type',
      { upload: ID, source: { kind: 'path', path: '/a', mimeType: 'a\r\nb' } },
    ],
    ['bytes without data', { upload: ID, source: { kind: 'bytes', name: 'a', mimeType: '' } }],
    [
      'bytes without a name',
      { upload: ID, source: { kind: 'bytes', name: ' ', mimeType: '', data: new Uint8Array() } },
    ],
    ['an unknown kind', { upload: ID, source: { kind: 'url', path: '/a', mimeType: '' } }],
  ])('refuses %s', (_label, raw) => {
    expect(parseUploadRequest(raw)).toEqual({ ok: false, error: 'Invalid upload' })
  })
})

function harness(upload: ServerMedia['upload']) {
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  const ipc = {
    handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
      handlers.set(channel, handler)
    },
    removeHandler: (channel: string) => handlers.delete(channel),
  }
  const media = { upload: vi.fn(upload), cancel: vi.fn() }
  let now = 0
  const stop = registerMediaUploadIpc({
    ipc: ipc as never,
    media,
    now: () => now,
  })
  const destroyed: (() => void)[] = []
  const sender = (type = 'window') => ({
    send: vi.fn(),
    isDestroyed: () => false,
    getType: () => type,
    once: (_name: string, listener: () => void) => destroyed.push(listener),
    off: vi.fn(),
  })
  const start = (from: ReturnType<typeof sender>, raw: unknown) =>
    handlers.get(MEDIA_UPLOAD_CHANNELS.start)?.({ sender: from }, raw) as Promise<ServerMediaUpload>
  const cancel = (raw: unknown) => handlers.get(MEDIA_UPLOAD_CHANNELS.cancel)?.({}, raw)
  return {
    media,
    sender,
    start,
    cancel,
    destroyed,
    stop,
    handlers,
    tick: (ms: number) => (now += ms),
  }
}

const request = {
  upload: ID,
  source: { kind: 'path', path: '/srv/clip.mov', mimeType: 'video/quicktime' },
}

describe('media upload IPC', () => {
  it('uploads for an app window and sends throttled progress, always the last one', async () => {
    let tick: (ms: number) => void = () => undefined
    const h = harness(async (_source, options) => {
      for (let sent = 100; sent <= 900; sent += 100) {
        options?.onProgress?.(sent, 900)
        tick(30)
      }
      return { ok: true, attachment: STORED }
    })
    tick = h.tick
    const window = h.sender()

    await expect(h.start(window, request)).resolves.toEqual({ ok: true, attachment: STORED })

    expect(h.media.upload).toHaveBeenCalledWith(request.source, expect.objectContaining({ id: ID }))
    const shown = window.send.mock.calls.map(([channel, progress]) => {
      expect(channel).toBe(MEDIA_UPLOAD_CHANNELS.progress)
      return (progress as { sent: number }).sent
    })
    expect(shown).toEqual([100, 500, 900])
  })

  it('refuses a request from a guest page or with a bad shape without uploading', async () => {
    const h = harness(async () => ({ ok: true, attachment: STORED }))
    await expect(h.start(h.sender('webview'), request)).resolves.toEqual({
      ok: false,
      error: 'Invalid upload',
    })
    await expect(h.start(h.sender(), { ...request, upload: 'nope' })).resolves.toEqual({
      ok: false,
      error: 'Invalid upload',
    })
    expect(h.media.upload).not.toHaveBeenCalled()
  })

  it('cancels by id, and cancels when the window that started it closes', async () => {
    let finish: (result: ServerMediaUpload) => void = () => undefined
    const h = harness(() => new Promise((resolve) => (finish = resolve)))
    const running = h.start(h.sender(), request)
    h.cancel('not-an-id')
    h.cancel(ID)
    for (const listener of h.destroyed) listener()
    finish({ ok: false, error: 'cancelled' })
    await running
    expect(h.media.cancel.mock.calls).toEqual([[ID], [ID]])
    h.stop()
    expect(h.handlers.size).toBe(0)
  })
})
