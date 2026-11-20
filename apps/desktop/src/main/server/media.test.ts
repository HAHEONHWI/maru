import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMain } from 'electron'
import {
  createDeviceIdentity,
  publicKeyRawBase64Url,
  signDevicePayload,
} from '@chaeyn/maru-openclaw-bridge'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OutgoingFile } from '../../shared/assistant'
import { LOCAL_FILE_CHANNELS, serverMediaRef } from '../../shared/local-files'
import { readLocalImageBytes } from '../local-files/image-bytes'
import { registerLocalFilesIpc } from '../local-files/ipc'
import { createServerAssistant } from './assistant'
import { connectMaruServer } from './client'
import { FakeMaruServer } from './fake-server'
import { createServerMedia, headerName, serverMediaUrl } from './media'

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

async function setup() {
  const server = await FakeMaruServer.start()
  cleanups.push(() => server.close())
  server.createBot('scout', 'Scout')
  const keys = createDeviceIdentity()
  const device = server.addDevice(publicKeyRawBase64Url(keys.publicKeyPem))
  const sign = (text: string) => signDevicePayload(keys.privateKeyPem, text)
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
      fetch: (url, init) => fetch(url, init),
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

describe('headerName', () => {
  it('keeps printable ASCII names and replaces what a header cannot carry', () => {
    expect(headerName(' report v2.pdf ')).toBe('report v2.pdf')
    expect(headerName('café.png')).toBe('cafe.png')
    expect(headerName('사진.png')).toBe('file.png')
    expect(headerName('notes 사진.txt')).toBe('notes _.txt')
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
    const sent = h.sends().at(-1)?.params as { attachments: { media: string }[] }
    expect(sent.attachments.map((file) => file.media)).toEqual([sha(PNG), sha(other)])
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
    const gatewayMedia = vi.fn()
    registerLocalFilesIpc({
      ipc,
      getWindow: () => null,
      openPath: vi.fn(),
      showItemInFolder: vi.fn(),
      chooseSavePath: async () => target,
      gatewayMedia,
      serverMedia: (value) => h.media.resolve(value),
    })
    const event = { sender: { getType: () => 'window' } }
    await expect(
      handlers.get(LOCAL_FILE_CHANNELS.save)?.(event, ref, 'chart.png'),
    ).resolves.toEqual({ ok: true })
    expect(new Uint8Array(await readFile(target))).toEqual(PNG)

    const copied = await readLocalImageBytes(ref, gatewayMedia, (value) => h.media.resolve(value))
    expect(copied.ok && new Uint8Array(copied.bytes)).toEqual(PNG)
    expect(gatewayMedia).not.toHaveBeenCalled()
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

describe('Maru Server media: the Gateway path is untouched', () => {
  it('sends Gateway refs to the Gateway cache and server refs to the server cache', async () => {
    const gatewayMedia = vi.fn(async () => ({ ok: false as const, error: 'gateway' }))
    const serverMedia = vi.fn(async () => ({ ok: false as const, error: 'server' }))
    const { ipc, handlers } = fakeIpc()
    registerLocalFilesIpc({
      ipc,
      getWindow: () => null,
      openPath: vi.fn(),
      showItemInFolder: vi.fn(),
      gatewayMedia,
      serverMedia,
    })
    const event = { sender: { getType: () => 'window' } }
    const open = handlers.get(LOCAL_FILE_CHANNELS.open)
    const gatewayRef = 'media://inbound/a---1.png'
    const serverRef = serverMediaRef(sha(PNG))

    await expect(open?.(event, gatewayRef)).resolves.toEqual({ ok: false, error: 'gateway' })
    await expect(open?.(event, serverRef)).resolves.toEqual({ ok: false, error: 'server' })
    expect(gatewayMedia.mock.calls).toEqual([[gatewayRef]])
    expect(serverMedia.mock.calls).toEqual([[serverRef]])
  })

  it('keeps a server ref away from a Gateway-only setup', async () => {
    const gatewayMedia = vi.fn()
    const { ipc, handlers } = fakeIpc()
    registerLocalFilesIpc({
      ipc,
      getWindow: () => null,
      openPath: vi.fn(),
      showItemInFolder: vi.fn(),
      gatewayMedia,
    })
    const event = { sender: { getType: () => 'window' } }
    await expect(
      handlers.get(LOCAL_FILE_CHANNELS.open)?.(event, serverMediaRef(sha(PNG))),
    ).resolves.toEqual({ ok: false, error: 'Not connected to a Maru Server.' })
    expect(gatewayMedia).not.toHaveBeenCalled()
  })
})
