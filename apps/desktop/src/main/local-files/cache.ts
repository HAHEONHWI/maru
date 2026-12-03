import { randomUUID } from 'node:crypto'
import {
  chmod,
  constants,
  copyFile,
  mkdir,
  open,
  readdir,
  rename,
  rm,
  stat,
  utimes,
  writeFile,
} from 'node:fs/promises'
import { basename, extname, join } from 'node:path'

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

async function placeCached(
  dir: string,
  name: string,
  limit: number,
  fill: (partial: string) => Promise<boolean>,
): Promise<string | null> {
  const file = join(dir, name)
  await mkdir(dir, { recursive: true })
  const partial = `${file}.${randomUUID()}.part`
  try {
    if (!(await fill(partial))) {
      await rm(partial, { force: true })
      return null
    }
  } catch (error) {
    await rm(partial, { force: true })
    throw error
  }
  await rename(partial, file)
  await prune(dir, name, limit)
  return file
}

export async function writeCached(
  dir: string,
  name: string,
  bytes: Uint8Array,
  limit: number,
): Promise<string> {
  const file = await placeCached(dir, name, limit, async (partial) => {
    await writeFile(partial, bytes)
    return true
  })
  return file ?? join(dir, name)
}

export async function copyCached(
  dir: string,
  name: string,
  source: string,
  limit: number,
): Promise<string | null> {
  return placeCached(dir, name, limit, async (partial) => {
    await copyFile(source, partial)
    return true
  })
}

export async function streamCached(
  dir: string,
  name: string,
  body: ReadableStream<Uint8Array>,
  options: { limit: number; maxBytes: number; onChunk?: () => void },
): Promise<string | null> {
  return placeCached(dir, name, options.limit, async (partial) => {
    const reader = body.getReader()
    const handle = await open(partial, 'w')
    let total = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) return true
        total += value.byteLength
        options.onChunk?.()
        if (total > options.maxBytes) {
          await reader.cancel()
          return false
        }
        await handle.write(value)
      }
    } finally {
      await handle.close()
    }
  })
}

const OPEN_DIR = 'open'
const OPEN_COPY_TTL_MS = 24 * 60 * 60 * 1000
const OPEN_NAME_MAX = 200

function withoutControls(text: string): string {
  let out = ''
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    if (code > 0x1f && code !== 0x7f) out += char
  }
  return out
}

export function openCopyName(name: string | undefined, cachedPath: string): string {
  const cleaned = withoutControls(name ?? '')
    .split(/[\\/]/)
    .at(-1)
    ?.normalize('NFC')
    .trim()
  const fallback = basename(cachedPath)
  const chosen = cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned : fallback
  return chosen.length > OPEN_NAME_MAX ? chosen.slice(-OPEN_NAME_MAX) : chosen
}

async function pruneOpenCopies(dir: string, now: number): Promise<void> {
  const root = join(dir, OPEN_DIR)
  const names = await readdir(root).catch(() => [] as string[])
  await Promise.all(
    names.map(async (name) => {
      const folder = join(root, name)
      const info = await stat(folder).catch(() => null)
      if (info && now - info.mtimeMs > OPEN_COPY_TTL_MS) {
        await rm(folder, { recursive: true, force: true })
      }
    }),
  )
}

export async function placeOpenCopy(
  dir: string,
  cachedPath: string,
  name: string | undefined,
  now: number = Date.now(),
): Promise<string> {
  await pruneOpenCopies(dir, now)
  const folder = join(dir, OPEN_DIR, randomUUID())
  await mkdir(folder, { recursive: true })
  const target = join(folder, openCopyName(name, cachedPath))
  await copyFile(cachedPath, target, constants.COPYFILE_FICLONE)
  await chmod(target, 0o444)
  return target
}
