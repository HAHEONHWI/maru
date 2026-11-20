import { randomUUID } from 'node:crypto'
import { mkdir, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'

export const MEDIA_CACHE_BYTES = 256 * 1024 * 1024

export async function findCached(dir: string, key: string): Promise<string | null> {
  const names = await readdir(dir).catch(() => [] as string[])
  const name = names.find(
    (entry) => (entry === key || entry.startsWith(`${key}.`)) && !entry.endsWith('.part'),
  )
  return name ? join(dir, name) : null
}

export async function touchCached(file: string): Promise<void> {
  const now = new Date()
  await utimes(file, now, now).catch(() => undefined)
}

export async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array | null> {
  const reader = response.body?.getReader()
  if (!reader) return null
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

export function extensionOfName(name: string): string {
  const ext = extname(name.split(/[\\/]/).at(-1) ?? '').toLowerCase()
  return /^\.[a-z0-9]{1,8}$/.test(ext) ? ext : ''
}

export function extensionOfType(contentType: string): string {
  const subtype = /^[a-z]+\/([a-z0-9]{1,8})(?:[;+\s]|$)/i.exec(contentType)?.[1]?.toLowerCase()
  return subtype ? `.${subtype}` : ''
}

async function prune(dir: string, keep: string, limit: number): Promise<void> {
  const names = await readdir(dir).catch(() => [] as string[])
  const files = (
    await Promise.all(
      names.map(async (name) => {
        const info = await stat(join(dir, name)).catch(() => null)
        return info?.isFile() ? { name, size: info.size, mtime: info.mtimeMs } : null
      }),
    )
  ).filter((file) => file !== null)
  let total = files.reduce((sum, file) => sum + file.size, 0)
  for (const file of files.sort((a, b) => a.mtime - b.mtime)) {
    if (total <= limit) break
    if (file.name === keep) continue
    await rm(join(dir, file.name), { force: true })
    total -= file.size
  }
}

export async function writeCached(
  dir: string,
  name: string,
  bytes: Uint8Array,
  limit: number,
): Promise<string> {
  const file = join(dir, name)
  await mkdir(dir, { recursive: true })
  const partial = `${file}.${randomUUID()}.part`
  await writeFile(partial, bytes)
  await rename(partial, file)
  await prune(dir, name, limit)
  return file
}
