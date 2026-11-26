import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  encodeMediaName,
  fileNameFromContentDisposition,
  MEDIA_NAME_HEADER,
  nfc,
} from '@chaeyn/maru-protocol'
import type { IpcMain } from 'electron'
import { testDevice } from './test-device'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OutgoingFile } from '../../shared/assistant'
import { LOCAL_FILE_CHANNELS, serverMediaRef } from '../../shared/local-files'
import { zipStore } from '../artifactZip'
import { readLocalImageBytes } from '../local-files/image-bytes'
import { registerLocalFilesIpc } from '../local-files/ipc'
import { createServerAssistant } from './assistant'
import { connectMaruServer } from './client'
import { FakeMaruServer } from './fake-server'
import { createServerMedia, serverMediaUrl } from './media'

const KEY = 'agent:scout:main'
const CONVERSATION = 'scout-main'
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7])

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

function png(name = 'shot.png', data = PNG): OutgoingFile {
  return { name, mimeType: 'image/png', data }
}

async function tempDir() {
  const dir = await mkdtemp(join(tmpdir(), 'maru-server-media-'))
  cleanups.push(() => rm(dir, { recursive: true, force: true }))
  return join(dir, 'cache')
}

async function setup(
  fetchImpl: (url: string, init: RequestInit) => Promise<Response> = (url, init) =>
    fetch(url, init),
) {
  const server = await FakeMaruServer.start()
  cleanups.push(() => server.close())
  server.createBot('scout', 'Scout')
  const keys = testDevice()
  const device = server.addDevice(keys.publicKey)
  const sign = (text: string) => keys.sign(text)
  const client = connectMaruServer({
    url: server.url,
    device,
    sign,
    headers: () => undefined,
    onStatus: () => undefined,
    onRoster: () => undefined,
    onEvent: (frame) => chat.apply(frame),
    delay: () => 5,
  })
  cleanups.push(() => client.stop())
  const cacheDir = await tempDir()
  const makeMedia = (dir = cacheDir) =>
    createServerMedia({
      cacheDir: dir,
      target: () => ({ url: server.url, device }),
      sign,
      headers: () => undefined,
      fetch: (url, init) => fetchImpl(url, init),
    })
  const media = makeMedia()
  let ids = 0
  const chat = createServerAssistant({
    call: (method, params, answered) => client.call(method, params, answered),
    roster: () => client.roster(),
    emit: () => undefined,
    upload: (file) => media.upload(file),
    newId: () => `id-${String(++ids)}`,
  })
  await vi.waitFor(() => expect(client.roster().bots.map((bot) => bot.id)).toEqual(['scout']))
  const sends = () => server.requests.filter((frame) => frame.method === 'conversation.send')
  return { server, chat, media, makeMedia, cacheDir, sends }
}

describe('serverMediaUrl', () => {
  it('serves media on the same host as the WebSocket', () => {
    expect(serverMediaUrl('wss://maru.example.com/ws?x=1', '/media')).toBe(
      'https://maru.example.com/media',
    )
    expect(serverMediaUrl('ws://127.0.0.1:7777', '/media/abc')).toBe(
      'http://127.0.0.1:7777/media/abc',
    )
  })
})

const PPTX_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'

function notesPptx(): Uint8Array {
  const text = new TextEncoder()
  return zipStore([
    { path: '[Content_Types].xml', bytes: text.encode('<Types/>') },
    { path: 'ppt/presentation.xml', bytes: text.encode('<p:presentation/>') },
    {
      path: 'ppt/notesSlides/notesSlide1.xml',
      bytes: text.encode('<p:notes>speaker note</p:notes>'),
    },
  ])
}

function sentMediaName(init: RequestInit): string | undefined {
  const headers = init.headers
  if (typeof headers !== 'object' || headers === null) return undefined
  const value = (headers as Record<string, unknown>)[MEDIA_NAME_HEADER]
  return typeof value === 'string' ? value : undefined
}

/** Central-directory names of a stored zip, in archive order. */
function zipEntryNames(bytes: Uint8Array): string[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let eocd = -1
  const scanFrom = Math.max(0, bytes.byteLength - 22 - 0xffff)
  for (let index = bytes.byteLength - 22; index >= scanFrom; index -= 1) {
    if (view.getUint32(index, true) === 0x06054b50) {
      eocd = index
      break
    }
  }
  if (eocd < 0) throw new Error('not a zip')
  const count = view.getUint16(eocd + 10, true)
  let offset = view.getUint32(eocd + 16, true)
  const names: string[] = []
  const decoder = new TextDecoder()
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > bytes.byteLength || view.getUint32(offset, true) !== 0x02014b50) {
      throw new Error('bad zip central directory')
    }
    const nameLength = view.getUint16(offset + 28, true)
    const extraLength = view.getUint16(offset + 30, true)
    const commentLength = view.getUint16(offset + 32, true)
    const start = offset + 46
    names.push(decoder.decode(bytes.subarray(start, start + nameLength)))
    offset = start + nameLength + extraLength + commentLength
  }
  return names
}

describe('Maru Server media: a non-ASCII file name round-trips', () => {
  it('keeps Korean, Japanese, emoji, and spaced names from upload through download', async () => {
    const seen: { method: string; name: string | undefined; disposition: string | null }[] = []
    const h = await setup(async (url, init) => {
      const response = await fetch(url, init)
      seen.push({
        method: init.method ?? 'GET',
        name: sentMediaName(init),
        disposition: response.headers.get('content-disposition'),
      })
      return response
    })
    const pptx = notesPptx()
    const decomposed = '계획.png'.normalize('NFD')
    const files: OutgoingFile[] = [
      { name: '사진.png', mimeType: 'image/png', data: new Uint8Array([1, 2, 3]) },
      { name: '写真.jpg', mimeType: 'image/jpeg', data: new Uint8Array([4, 5, 6]) },
      { name: 'note 📄.md', mimeType: 'text/markdown', data: new Uint8Array([7, 8, 9]) },
      { name: 'my file.md', mimeType: 'text/markdown', data: new Uint8Array([10, 11, 12]) },
      { name: '발표 ノート 📄.pptx', mimeType: PPTX_TYPE, data: pptx },
      { name: decomposed, mimeType: 'image/png', data: new Uint8Array([13, 14, 15]) },
    ]
    const stored = files.map((file) => nfc(file.name))

    const result = await h.chat.send({ sessionKey: KEY, text: 'files', files })

    expect(result).toMatchObject({ ok: true })
    expect(h.sends().at(-1)?.params).toMatchObject({
      attachments: stored.map((name) => ({ name })),
    })
    expect(h.server.messages(CONVERSATION).at(-1)).toMatchObject({
      kind: 'user',
      attachments: stored.map((name) => ({ name })),
    })
    expect(seen.filter((row) => row.method === 'PUT').map((row) => row.name)).toEqual(
      files.map((file) => encodeMediaName(nfc(file.name))),
    )

    const fresh = h.makeMedia(await tempDir())
    const downloaded: Uint8Array[] = []
    for (const file of files) {
      const resolved = await fresh.resolve(serverMediaRef(sha(file.data)))
      expect(resolved.ok).toBe(true)
      if (!resolved.ok) continue
      const bytes = new Uint8Array(await readFile(resolved.path))
      expect(sha(bytes)).toBe(sha(file.data))
      expect(bytes).toEqual(file.data)
      downloaded.push(bytes)
    }
    const dispositions = seen
      .filter((row) => row.method === 'GET' && row.disposition)
      .map((row) => row.disposition ?? '')
    expect(dispositions.map((header) => fileNameFromContentDisposition(header))).toEqual(stored)
    for (const header of dispositions) {
      expect([...header].every((char) => char.charCodeAt(0) <= 0x7e)).toBe(true)
    }
    const saved = downloaded.find((bytes) => sha(bytes) === sha(pptx))
    if (!saved) throw new Error('missing pptx')
    expect(zipEntryNames(saved)).toEqual(zipEntryNames(pptx))
    expect(zipEntryNames(saved).filter((name) => name.startsWith('ppt/notesSlides/'))).toEqual([
      'ppt/notesSlides/notesSlide1.xml',
    ])
  })
})

describe('Maru Server media: upload then send', () => {
  it('uploads the file, then sends the media id with the message', async () => {
    const h = await setup()
    const id = sha(PNG)

    const result = await h.chat.send({ sessionKey: KEY, text: 'look', files: [png()] })

    expect(result).toMatchObject({ ok: true })
    expect(h.server.mediaRequests).toEqual([{ method: 'PUT', pathname: '/media' }])
    const attachment = { media: id, name: 'shot.png', type: 'image/png', size: PNG.byteLength }
    expect(h.sends().at(-1)?.params).toMatchObject({ text: 'look', attachments: [attachment] })
    expect(h.server.messages(CONVERSATION).at(-1)).toMatchObject({
      kind: 'user',
      attachments: [attachment],
    })
  })

  it('sends a file with no text and several files in order', async () => {
    const h = await setup()
    const other = new Uint8Array([1, 2, 3])

    const result = await h.chat.send({
      sessionKey: KEY,
      text: '',
      files: [png(), { name: 'a.txt', mimeType: 'text/plain', data: other }],
    })

    expect(result).toMatchObject({ ok: true })
    expect(h.sends().at(-1)?.params).toMatchObject({
      attachments: [{ media: sha(PNG) }, { media: sha(other) }],
    })
  })
})

describe('Maru Server media: the cache is keyed by media id', () => {
  it('keeps the uploaded bytes under the media id, so the sent image needs no download', async () => {
    const h = await setup()
    const id = sha(PNG)
    await h.chat.send({ sessionKey: KEY, text: '', files: [png()] })

    expect(await readdir(h.cacheDir)).toEqual([`${id}.png`])
    const resolved = await h.media.resolve(serverMediaRef(id))
    expect(resolved).toEqual({ ok: true, path: join(h.cacheDir, `${id}.png`) })
    expect(h.server.mediaRequests.filter((request) => request.method === 'GET')).toEqual([])
  })

  it('stores the same bytes once, whatever the local file was called', async () => {
    const h = await setup()
    await h.chat.send({ sessionKey: KEY, text: '', files: [png('a.png')] })
    await h.chat.send({ sessionKey: KEY, text: '', files: [png('b.png')] })

    expect(await readdir(h.cacheDir)).toEqual([`${sha(PNG)}.png`])
    expect(h.sends().at(-1)?.params).toMatchObject({ attachments: [{ name: 'a.png' }] })
  })

  it('downloads a media id once with a signed request and reads it from the cache after', async () => {
    const h = await setup()
    const sent = h.server.addMedia(PNG, 'chart.png', 'image/png')
    const fresh = h.makeMedia(await tempDir())

    const [first, second] = await Promise.all([
      fresh.resolve(serverMediaRef(sent.media)),
      fresh.resolve(serverMediaRef(sent.media)),
    ])
    const third = await fresh.resolve(serverMediaRef(sent.media))

    expect(first.ok && first.path.endsWith(`${sent.media}.png`)).toBe(true)
    expect(second).toEqual(first)
    expect(third).toEqual(first)
    if (first.ok) expect(new Uint8Array(await readFile(first.path))).toEqual(PNG)
    expect(h.server.mediaRequests).toEqual([{ method: 'GET', pathname: `/media/${sent.media}` }])
  })

  it('downloads a file whose name has Korean, spaces, or an emoji', async () => {
    const h = await setup()
    const fresh = h.makeMedia(await tempDir())
    const cases = [
      ['노트-검색어-각도.md', new Uint8Array([1, 2, 3])],
      ['my file.md', new Uint8Array([4, 5, 6])],
      ['note 📄.md', new Uint8Array([7, 8, 9])],
    ] as const
    for (const [name, bytes] of cases) {
      const sent = h.server.addMedia(bytes, name, 'text/markdown')
      const resolved = await fresh.resolve(serverMediaRef(sent.media))
      expect(resolved.ok).toBe(true)
      if (!resolved.ok) continue
      expect(resolved.path.endsWith(`${sent.media}.md`)).toBe(true)
      expect(new Uint8Array(await readFile(resolved.path))).toEqual(bytes)
    }
  })

  it('refuses refs that are not server media, and media the server does not have', async () => {
    const h = await setup()
    await expect(h.media.resolve('media://inbound/a.png')).resolves.toEqual({
      ok: false,
      error: 'Not a Maru Server media reference.',
    })
    await expect(h.media.resolve(serverMediaRef('0'.repeat(64)))).resolves.toEqual({
      ok: false,
      error: 'no media',
    })
  })
})

function fakeIpc() {
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  const ipc = {
    handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
      handlers.set(channel, handler)
    },
    removeHandler: (channel: string) => handlers.delete(channel),
  } as unknown as Pick<IpcMain, 'handle' | 'removeHandler'>
  return { ipc, handlers }
}

describe('Maru Server media: a received attachment renders from the reference', () => {
  it('draws the chip from the reference, then saves and copies the image through the cache', async () => {
    const h = await setup()
    const sent = h.server.addMedia(PNG, 'chart.png', 'image/png')
    h.server.addRow({
      kind: 'assistant',
      id: 'reply-1',
      conversation: CONVERSATION,
      turn: null,
      text: 'here',
      post: 'reply',
      attachments: [sent],
      model: null,
    })

    const history = await h.chat.openSession(KEY)
    const ref = serverMediaRef(sent.media)
    expect(history.messages.at(-1)?.attachments).toEqual([
      { name: 'chart.png', mimeType: 'image/png', size: PNG.byteLength, ref },
    ])

    const target = join(await tempDir(), '..', 'saved.png')
    const { ipc, handlers } = fakeIpc()
    registerLocalFilesIpc({
      ipc,
      getWindow: () => null,
      openPath: vi.fn(),
      showItemInFolder: vi.fn(),
      chooseSavePath: async () => target,
      serverMedia: (value) => h.media.resolve(value),
    })
    const event = { sender: { getType: () => 'window' } }
    await expect(
      handlers.get(LOCAL_FILE_CHANNELS.save)?.(event, ref, 'chart.png'),
    ).resolves.toEqual({ ok: true })
    expect(new Uint8Array(await readFile(target))).toEqual(PNG)

    const copied = await readLocalImageBytes(ref, (value) => h.media.resolve(value))
    expect(copied.ok && new Uint8Array(copied.bytes)).toEqual(PNG)
    expect(h.server.mediaRequests).toEqual([{ method: 'GET', pathname: `/media/${sent.media}` }])
  })
})

describe('Maru Server media: an upload error surfaces', () => {
  it('returns the server reason and sends nothing', async () => {
    const h = await setup()
    h.server.mediaLimit = 4

    const result = await h.chat.send({ sessionKey: KEY, text: 'big', files: [png()] })

    expect(result).toEqual({
      ok: false,
      error: 'shot.png was not uploaded: upload is over the limit',
    })
    expect(h.sends()).toEqual([])
    await expect(readdir(h.cacheDir)).rejects.toThrow()
  })

  it('stops at the first refused file of several', async () => {
    const h = await setup()
    h.server.failMedia = { status: 401, code: 'revoked', message: 'this device was revoked' }

    const result = await h.chat.send({ sessionKey: KEY, text: '', files: [png(), png('b.png')] })

    expect(result).toEqual({
      ok: false,
      error: 'shot.png was not uploaded: this device was revoked',
    })
    expect(h.server.mediaRequests).toHaveLength(1)
    expect(h.sends()).toEqual([])
  })

  it('says so when the server cannot be reached, without a local copy', async () => {
    const cacheDir = await tempDir()
    const media = (target: { url: string; device: string } | null) =>
      createServerMedia({
        cacheDir,
        target: () => target,
        sign: () => 'x',
        headers: () => undefined,
        fetch: () => Promise.reject(new Error('connect ECONNREFUSED')),
      })

    await expect(media({ url: 'ws://127.0.0.1:9', device: 'd' }).upload(png())).resolves.toEqual({
      ok: false,
      error: 'Could not upload shot.png: connect ECONNREFUSED',
    })
    await expect(media(null).upload(png())).resolves.toEqual({
      ok: false,
      error: 'Not connected to a Maru Server.',
    })
    await expect(readdir(cacheDir)).rejects.toThrow()
  })

  it('does not change files on an edit', async () => {
    const h = await setup()
    const result = await h.chat.send({
      sessionKey: KEY,
      text: 'again',
      files: [png()],
      replaceId: 'm-1',
    })
    expect(result).toEqual({
      ok: false,
      error: 'Editing a message to a Maru Server bot cannot change its files.',
    })
    expect(h.server.mediaRequests).toEqual([])
  })
})

describe('Maru Server media: opening a reference', () => {
  it('sends server refs to the server cache', async () => {
    const serverMedia = vi.fn(async () => ({ ok: false as const, error: 'server' }))
    const { ipc, handlers } = fakeIpc()
    registerLocalFilesIpc({
      ipc,
      getWindow: () => null,
      openPath: vi.fn(),
      showItemInFolder: vi.fn(),
      serverMedia,
    })
    const event = { sender: { getType: () => 'window' } }
    const serverRef = serverMediaRef(sha(PNG))
    await expect(handlers.get(LOCAL_FILE_CHANNELS.open)?.(event, serverRef)).resolves.toEqual({
      ok: false,
      error: 'server',
    })
    expect(serverMedia.mock.calls).toEqual([[serverRef]])
  })

  it('says so when no server is paired', async () => {
    const { ipc, handlers } = fakeIpc()
    registerLocalFilesIpc({
      ipc,
      getWindow: () => null,
      openPath: vi.fn(),
      showItemInFolder: vi.fn(),
    })
    const event = { sender: { getType: () => 'window' } }
    await expect(
      handlers.get(LOCAL_FILE_CHANNELS.open)?.(event, serverMediaRef(sha(PNG))),
    ).resolves.toEqual({ ok: false, error: 'Not connected to a Maru Server.' })
  })
})
