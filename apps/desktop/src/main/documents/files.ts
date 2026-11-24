import { open, rename, rm, mkdir, type FileHandle } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { dirname, join, basename } from 'node:path'

async function writeAll(handle: FileHandle, bytes: Uint8Array): Promise<void> {
  let offset = 0
  while (offset < bytes.byteLength) {
    const written = await handle.write(bytes.subarray(offset))
    if (written.bytesWritten <= 0) throw new Error('Could not write the documents cache.')
    offset += written.bytesWritten
  }
}

/** Directory entries survive a crash only after the directory itself is synced. */
export async function syncDirectory(dir: string): Promise<void> {
  const handle = await open(dir, 'r').catch(() => null)
  if (handle === null) return
  try {
    await handle.sync().catch(() => undefined)
  } finally {
    await handle.close()
  }
}

/**
 * Write `bytes` to a temporary file in the same directory, fsync it, then rename it over `path`.
 * `beforeRename` runs after the temp file is durable and before the rename. A throw there leaves
 * the previous file in place, which is what a killed process looks like.
 */
export async function writeAtomic(
  path: string,
  bytes: Uint8Array,
  options?: { beforeRename?: () => void | Promise<void> },
): Promise<void> {
  const dir = dirname(path)
  await mkdir(dir, { recursive: true })
  const tmp = join(dir, `.${basename(path)}.${randomBytes(6).toString('hex')}.tmp`)
  const handle = await open(tmp, 'w')
  try {
    await writeAll(handle, bytes)
    await handle.sync()
  } catch (error) {
    await handle.close()
    await rm(tmp, { force: true })
    throw error
  }
  await handle.close()
  try {
    await options?.beforeRename?.()
  } catch (error) {
    await rm(tmp, { force: true })
    throw error
  }
  await rename(tmp, path)
  await syncDirectory(dir)
}
