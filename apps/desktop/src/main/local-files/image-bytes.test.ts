import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readLocalImageBytes } from './image-bytes'

const dirs: string[] = []

async function tempFile(name: string, bytes: Uint8Array): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'maru-image-bytes-'))
  dirs.push(dir)
  const path = join(dir, name)
  await writeFile(path, bytes)
  return path
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('readLocalImageBytes', () => {
  it('reads the full bytes of a local file', async () => {
    const path = await tempFile('cat.png', new Uint8Array([0x89, 0x50, 1, 2]))
    const result = await readLocalImageBytes(path)
    expect(result.ok && [...result.bytes]).toEqual([0x89, 0x50, 1, 2])
  })

  it('reads a Gateway media ref from the media cache', async () => {
    const cached = await tempFile('cached.png', new Uint8Array([7, 7]))
    const gatewayMedia = vi.fn(async () => ({ ok: true as const, path: cached }))
    const ref = 'media://inbound/shot---ab12.png'
    const result = await readLocalImageBytes(ref, gatewayMedia)
    expect(gatewayMedia).toHaveBeenCalledWith(ref)
    expect(result.ok && [...result.bytes]).toEqual([7, 7])
  })

  it('fails for refs without a Gateway, missing files, and relative paths', async () => {
    await expect(readLocalImageBytes('media://inbound/x.png')).resolves.toEqual({
      ok: false,
      error: 'Not connected to a Gateway.',
    })
    await expect(readLocalImageBytes('/no/such/file.png')).resolves.toMatchObject({ ok: false })
    await expect(readLocalImageBytes('cat.png')).resolves.toMatchObject({ ok: false })
  })
})
