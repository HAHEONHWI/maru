import { realpathSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveLocalFile, resolveLocalPath } from './paths'

const dirs: string[] = []

afterEach(async () => {
  const { rm } = await import('node:fs/promises')
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('resolveLocalFile', () => {
  it('resolves an existing regular file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'maru-local-'))
    dirs.push(dir)
    const file = join(dir, 'note.txt')
    await writeFile(file, 'hi')
    // macOS tmpdir is a symlink (/var -> /private/var); the resolver returns the real path.
    expect(resolveLocalFile(file)).toEqual({ path: realpathSync(file), size: 2 })
  })

  it('rejects missing paths, directories, and relative paths', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'maru-local-'))
    dirs.push(dir)
    await mkdir(join(dir, 'nested'))
    expect(resolveLocalFile(join(dir, 'missing.txt'))).toBe('File not found.')
    expect(resolveLocalFile(join(dir, 'nested'))).toBe('Path is not a file.')
    expect(resolveLocalFile('relative.txt')).toBe('Path must be an absolute local file path.')
  })
})

describe('resolveLocalFile with Gateway inbound media', () => {
  it('maps media://inbound/<id> to the file in the inbound media folder', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'maru-media-'))
    dirs.push(dir)
    const file = join(dir, 'Screenshot at 7.33.20 PM---ab12.png')
    await writeFile(file, 'png')
    expect(resolveLocalFile('media://inbound/Screenshot at 7.33.20 PM---ab12.png', dir)).toEqual({
      path: realpathSync(file),
      size: 3,
    })
  })

  it('refuses ids that would leave the inbound folder', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'maru-media-'))
    dirs.push(dir)
    expect(resolveLocalFile('media://inbound/../outside.txt', dir)).toBe(
      'Path must be an absolute local file path.',
    )
    expect(resolveLocalFile('media://inbound/missing.png', dir)).toBe('File not found.')
  })
})

describe('resolveLocalPath', () => {
  it('normalizes absolute paths without requiring the file to exist', () => {
    const result = resolveLocalPath('/tmp/does-not-exist-yet.txt')
    expect(result).toBe('/tmp/does-not-exist-yet.txt')
  })

  it('maps Gateway inbound media into the inbound media folder', () => {
    expect(resolveLocalPath('media://inbound/shot.png', '/state/media/inbound')).toBe(
      '/state/media/inbound/shot.png',
    )
  })
})
