import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createGatewayMediaCache, gatewayMediaUrl } from './gateway-media'

const REF = 'media://inbound/Screenshot 2026-11-18 at 7.33.20 PM---ab12.png'
const OUTGOING = '/api/chat/media/outgoing/agent%3Atest-box%3Amain/0001/full'
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4])

const dirs: string[] = []
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function cacheDir() {
  const dir = await mkdtemp(join(tmpdir(), 'maru-gw-media-'))
  dirs.push(dir)
  return join(dir, 'cache')
}

function image(bytes: Uint8Array = PNG, type = 'image/png') {
  return new Response(bytes, { status: 200, headers: { 'content-type': type } })
}

describe('gatewayMediaUrl', () => {
  it('turns the Gateway WebSocket URL into the HTTP route for a media ref', () => {
    expect(gatewayMediaUrl('wss://gw.example.com/', REF)).toBe(
      'https://gw.example.com/__openclaw__/assistant-media?source=media%3A%2F%2Finbound%2FScreenshot+2026-11-18+at+7.33.20+PM---ab12.png',
    )
    expect(gatewayMediaUrl('ws://127.0.0.1:18789', 'media://inbound/a.png')).toBe(
      'http://127.0.0.1:18789/__openclaw__/assistant-media?source=media%3A%2F%2Finbound%2Fa.png',
    )
    expect(gatewayMediaUrl('wss://gw.example.com', OUTGOING)).toBe(
      `https://gw.example.com${OUTGOING}`,
    )
    expect(gatewayMediaUrl('wss://gw.example.com', '/tmp/a.png')).toBeNull()
    expect(gatewayMediaUrl('not a url', REF)).toBeNull()
    expect(gatewayMediaUrl('file:///tmp/gw', REF)).toBeNull()
  })
})

describe('createGatewayMediaCache', () => {
  it('downloads inbound media with the operator bearer and serves later reads from the cache', async () => {
    const dir = await cacheDir()
    const fetch = vi.fn(async () => image())
    const cache = createGatewayMediaCache({
      cacheDir: dir,
      target: () => ({
        url: 'wss://gw.example.com',
        bearer: 'test-token',
        headers: { 'CF-Access-Client-Id': 'id' },
      }),
      fetch,
    })

    const first = await cache.resolve(REF)
    expect(first.ok).toBe(true)
    if (!first.ok) return
    expect(first.path.startsWith(dir)).toBe(true)
    expect(first.path.endsWith('.png')).toBe(true)
    expect(new Uint8Array(await readFile(first.path))).toEqual(PNG)
    expect(fetch).toHaveBeenCalledWith(
      gatewayMediaUrl('wss://gw.example.com', REF),
      expect.objectContaining({
        headers: { 'CF-Access-Client-Id': 'id', Authorization: 'Bearer test-token' },
        redirect: 'error',
      }),
    )

    await expect(cache.resolve(REF)).resolves.toEqual(first)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('shares one download between concurrent thumbnail and lightbox reads', async () => {
    const fetch = vi.fn(async () => image())
    const cache = createGatewayMediaCache({
      cacheDir: await cacheDir(),
      target: () => ({ url: 'wss://gw.example.com', bearer: 't' }),
      fetch,
    })
    const [a, b] = await Promise.all([cache.resolve(REF), cache.resolve(REF)])
    expect(a).toEqual(b)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('refuses non-media refs, missing connections, errors, and oversize files', async () => {
    const dir = await cacheDir()
    const offline = createGatewayMediaCache({ cacheDir: dir, target: () => null, fetch: vi.fn() })
    await expect(offline.resolve('/etc/passwd')).resolves.toEqual({
      ok: false,
      error: 'Not a Gateway media reference.',
    })
    await expect(offline.resolve('media://inbound/../x.png')).resolves.toMatchObject({ ok: false })
    await expect(offline.resolve(REF)).resolves.toEqual({
      ok: false,
      error: 'Not connected to a Gateway.',
    })

    const answer = (response: Response, maxBytes?: number) =>
      createGatewayMediaCache({
        cacheDir: dir,
        target: () => ({ url: 'wss://gw.example.com', bearer: 't' }),
        fetch: async () => response,
        ...(maxBytes ? { maxBytes } : {}),
      }).resolve(REF)

    await expect(answer(new Response('no', { status: 401 }))).resolves.toEqual({
      ok: false,
      error: 'The Gateway answered 401.',
    })
    await expect(answer(image(new Uint8Array(64)), 32)).resolves.toEqual({
      ok: false,
      error: 'The file is too large.',
    })
    expect(await readdir(dir).catch(() => [])).toEqual([])
  })

  it('caches any file type and names it so the system opens it with the right app', async () => {
    const cache = createGatewayMediaCache({
      cacheDir: await cacheDir(),
      target: () => ({ url: 'wss://gw.example.com', bearer: 't' }),
      fetch: async (url) =>
        url.includes('outgoing') ? image(PNG, 'image/png') : image(PNG, 'application/pdf'),
    })
    const pdf = await cache.resolve(
      '/__openclaw__/assistant-media?source=notes%2Freport.pdf&sessionKey=agent%3Atest-box%3Amain',
    )
    const outgoing = await cache.resolve(OUTGOING)
    expect(pdf.ok && pdf.path.endsWith('.pdf')).toBe(true)
    expect(outgoing.ok && outgoing.path.endsWith('.png')).toBe(true)
    await expect(cache.resolve(OUTGOING)).resolves.toEqual(outgoing)
  })

  it('prunes the oldest cached files past the cache limit', async () => {
    const dir = await cacheDir()
    const cache = createGatewayMediaCache({
      cacheDir: dir,
      target: () => ({ url: 'wss://gw.example.com', bearer: 't' }),
      fetch: async () => image(new Uint8Array(40)),
      cacheBytes: 100,
    })
    const { mkdir, utimes } = await import('node:fs/promises')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'old.png'), new Uint8Array(80))
    await utimes(join(dir, 'old.png'), new Date(1000), new Date(1000))

    const result = await cache.resolve(REF)
    expect(result.ok).toBe(true)
    const left = await readdir(dir)
    expect(left).not.toContain('old.png')
    expect(left).toHaveLength(1)
  })
})
