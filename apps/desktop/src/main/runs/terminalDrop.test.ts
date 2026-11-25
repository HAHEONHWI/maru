import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MAX_ATTACHMENT_BYTES } from '../../shared/assistant'
import { placeTerminalDrop, remoteDropScript, type DropExecResult } from './terminalDrop'

const PNG = new Uint8Array([137, 80, 78, 71])

function clock(ids: string[]) {
  let n = 0
  return {
    now: Date.now(),
    newId: () => ids[n++] ?? `id${String(n).padStart(14, '0')}`,
    toPng: (bytes: Uint8Array) => (bytes.byteLength === 0 ? null : PNG),
  }
}

describe('remoteDropScript', () => {
  it('writes base64 under the drop id and prunes folders older than a day', () => {
    const script = remoteDropScript([
      {
        id: 'abcdabcdabcdabcd',
        writes: [{ rel: 'my file.txt', bytes: new Uint8Array([104, 105]) }],
        printRel: 'my file.txt',
      },
    ])
    expect(script).toContain('mmin +1440')
    expect(script).toContain('$HOME/.cache/maru/drops')
    expect(script).toContain('abcdabcdabcdabcd')
    expect(script).toContain(`'${Buffer.from('hi').toString('base64')}'`)
    expect(script).toContain(`"$dest"/'my file.txt'`)
  })
})

describe('placeTerminalDrop', () => {
  const homes: string[] = []

  afterEach(async () => {
    await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })))
  })

  async function home(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'maru-drop-'))
    homes.push(dir)
    return dir
  }

  it('types a local file path and a folder path without copying them', async () => {
    const root = await home()
    const file = join(root, 'note.txt')
    const folder = join(root, 'src')
    await writeFile(file, 'hello')
    await mkdir(folder)
    const result = await placeTerminalDrop(
      { kind: 'local', home: root },
      { paths: [file, folder], files: [] },
      clock(['1111111111111111']),
      100,
    )
    expect(result).toEqual({ ok: true, text: `${file} ${folder}` })
    await expect(stat(join(root, '.cache', 'maru', 'drops'))).rejects.toThrow()
  })

  it('quotes a local path that has a space and refuses a file over the chat limit', async () => {
    const root = await home()
    const spaced = join(root, 'my file.txt')
    const huge = join(root, 'big.bin')
    await writeFile(spaced, 'ok')
    await writeFile(huge, Buffer.alloc(11))
    const result = await placeTerminalDrop(
      { kind: 'local', home: root },
      { paths: [spaced, huge], files: [] },
      clock(['1111111111111111']),
      10,
    )
    expect(result).toEqual({
      ok: true,
      text: `'${spaced}'`,
      warning: 'big.bin is over the 20.0 MB limit.',
    })
  })

  it('saves a pasted image as a PNG and deletes a drop older than 24 hours', async () => {
    const root = await home()
    const drops = join(root, '.cache', 'maru', 'drops')
    const stale = join(drops, 'stale-id')
    await mkdir(stale, { recursive: true })
    const past = new Date(Date.now() - 25 * 60 * 60 * 1000)
    await utimes(stale, past, past)
    const result = await placeTerminalDrop(
      { kind: 'local', home: root },
      { paths: [], files: [{ name: 'shot.jpg', bytes: new Uint8Array([1, 2, 3]), png: true }] },
      clock(['abcdabcdabcdabcd']),
    )
    const saved = join(drops, 'abcdabcdabcdabcd', 'shot.png')
    expect(result).toEqual({ ok: true, text: saved })
    expect(new Uint8Array(await readFile(saved))).toEqual(PNG)
    const mode = (await stat(saved)).mode & 0o077
    expect(mode).toBe(0)
    await expect(stat(stale)).rejects.toThrow()
  })

  it('types a local file that is under the chat limit', async () => {
    const root = await home()
    const huge = join(root, 'scan.pdf')
    await writeFile(huge, Buffer.alloc(1))
    const result = await placeTerminalDrop(
      { kind: 'local', home: root },
      { paths: [huge], files: [] },
      clock(['1111111111111111']),
      MAX_ATTACHMENT_BYTES,
    )
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.text).toBe(huge)
  })

  it('uploads a remote file and types the path the host prints', async () => {
    const root = await home()
    const file = join(root, 'note.txt')
    await writeFile(file, 'hello')
    const scripts: string[] = []
    const exec = async (script: string): Promise<DropExecResult> => {
      scripts.push(script)
      return {
        ok: true,
        stdout: '/home/remote/.cache/maru/drops/abcdabcdabcdabcd/note.txt\n',
      }
    }
    const result = await placeTerminalDrop(
      { kind: 'ssh', exec },
      { paths: [file], files: [] },
      clock(['abcdabcdabcdabcd']),
    )
    expect(result).toEqual({
      ok: true,
      text: '/home/remote/.cache/maru/drops/abcdabcdabcdabcd/note.txt',
    })
    expect(scripts[0]).toContain(Buffer.from('hello').toString('base64'))
    expect(scripts[0]).toContain('mmin +1440')
  })

  it('uploads a remote folder and keeps the folder as the typed path', async () => {
    const root = await home()
    const folder = join(root, 'notes')
    await mkdir(folder)
    await writeFile(join(folder, 'a.txt'), 'A')
    const scripts: string[] = []
    const exec = async (script: string): Promise<DropExecResult> => {
      scripts.push(script)
      return { ok: true, stdout: '/srv/.cache/maru/drops/abcdabcdabcdabcd/notes\n' }
    }
    const result = await placeTerminalDrop(
      { kind: 'ssh', exec },
      { paths: [folder], files: [] },
      clock(['abcdabcdabcdabcd']),
    )
    expect(result).toEqual({
      ok: true,
      text: '/srv/.cache/maru/drops/abcdabcdabcdabcd/notes',
    })
    expect(scripts[0]).toContain('notes/a.txt')
    expect(scripts[0]).toContain(Buffer.from('A').toString('base64'))
  })

  it('returns the ssh error and does not invent a path', async () => {
    const root = await home()
    const file = join(root, 'note.txt')
    await writeFile(file, 'hello')
    const result = await placeTerminalDrop(
      { kind: 'ssh', exec: async () => ({ ok: false, problem: 'Could not reach test-box.' }) },
      { paths: [file], files: [] },
      clock(['abcdabcdabcdabcd']),
    )
    expect(result).toEqual({ ok: false, reason: 'Could not reach test-box.' })
  })

  it('refuses an image it cannot decode', async () => {
    const root = await home()
    const result = await placeTerminalDrop(
      { kind: 'local', home: root },
      { paths: [], files: [{ name: 'shot.png', bytes: new Uint8Array(), png: true }] },
      clock(['abcdabcdabcdabcd']),
    )
    expect(result).toEqual({ ok: false, reason: 'Could not read the image.' })
  })
})
