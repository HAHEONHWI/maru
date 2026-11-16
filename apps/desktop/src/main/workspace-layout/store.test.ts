import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultTree, createDefaultWorkspaceLayout } from '../../shared/workspace-layout'
import { createWorkspaceLayoutStore } from './store'

let dir: string
const logs: string[] = []

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'maru-workspace-layout-'))
  logs.length = 0
})

afterEach(async () => {
  vi.restoreAllMocks()
  await rm(dir, { recursive: true, force: true })
})

describe('workspace layout store', () => {
  it('starts with the default layout when the file is missing', async () => {
    const file = join(dir, 'workspace-layout.json')
    const store = createWorkspaceLayoutStore(file, (message) => logs.push(message))
    const loaded = await store.load()
    expect(loaded.document.tree).toMatchObject({ type: 'pane', kind: 'chat' })
    expect(loaded.notice).toBeNull()
  })

  it('round-trips a patch atomically with mode 0600', async () => {
    const file = join(dir, 'workspace-layout.json')
    const store = createWorkspaceLayoutStore(file, (message) => logs.push(message))
    const tree = {
      type: 'split' as const,
      id: 'split-1',
      direction: 'row' as const,
      children: [
        { type: 'pane' as const, id: 'chat-1', kind: 'chat' as const, ref: 'agent:main:s1' },
        { type: 'pane' as const, id: 'term-1', kind: 'terminal' as const, ref: 'term/local/a' },
      ],
      sizes: [0.5, 0.5],
    }
    const saved = await store.applyPatch({
      tree,
      focusedPaneId: 'term-1',
      maximizedPaneId: null,
      poppedOut: [],
      paneZooms: {},
    })
    expect(saved.tree).toEqual(tree)
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    const onDisk = JSON.parse(await readFile(file, 'utf8'))
    expect(onDisk.tree).toEqual(tree)
    expect(onDisk.focusedPaneId).toBe('term-1')

    const again = createWorkspaceLayoutStore(file, (message) => logs.push(message))
    expect((await again.load()).document.focusedPaneId).toBe('term-1')
  })

  it('keeps main window bounds across tree patches', async () => {
    const file = join(dir, 'workspace-layout.json')
    const store = createWorkspaceLayoutStore(file, (message) => logs.push(message))
    await store.setMainWindow({
      bounds: { x: 40, y: 60, width: 1100, height: 700 },
      isMaximized: false,
      displayId: 2,
    })
    await store.applyPatch({
      tree: createDefaultTree('chat-9'),
      focusedPaneId: 'chat-9',
      maximizedPaneId: null,
      poppedOut: [],
      paneZooms: {},
    })
    const loaded = await store.load()
    expect(loaded.document.mainWindow).toEqual({
      bounds: { x: 40, y: 60, width: 1100, height: 700 },
      isMaximized: false,
      displayId: 2,
    })
  })

  it('quarantines a corrupt file and falls back to the default', async () => {
    const file = join(dir, 'workspace-layout.json')
    await writeFile(file, '{ nope')
    const store = createWorkspaceLayoutStore(file, (message) => logs.push(message))
    const loaded = await store.load()
    expect(loaded.document).toEqual(createDefaultWorkspaceLayout())
    expect(loaded.notice).toEqual({ kind: 'invalid', detail: 'not JSON' })
    expect(await readFile(join(dir, 'workspace-layout.invalid.json'), 'utf8')).toBe('{ nope')
    expect(logs.some((line) => line.includes('not JSON'))).toBe(true)
  })

  it('quarantines a newer version without overwriting it in place', async () => {
    const file = join(dir, 'workspace-layout.json')
    const newer = {
      version: 9,
      tree: createDefaultTree('future'),
      extra: 'keep-me',
    }
    await writeFile(file, `${JSON.stringify(newer)}\n`)
    const store = createWorkspaceLayoutStore(file, (message) => logs.push(message))
    const loaded = await store.load()
    expect(loaded.notice).toEqual({ kind: 'newer', version: 9 })
    expect(loaded.document.version).toBe(1)
    const bak = JSON.parse(await readFile(join(dir, 'workspace-layout.v9.bak.json'), 'utf8'))
    expect(bak).toEqual(newer)
  })

  it('quarantines an invalid tree shape', async () => {
    const file = join(dir, 'workspace-layout.json')
    await writeFile(file, `${JSON.stringify({ version: 1, tree: { type: 'pane' } })}\n`)
    const store = createWorkspaceLayoutStore(file, (message) => logs.push(message))
    const loaded = await store.load()
    expect(loaded.notice?.kind).toBe('invalid')
    expect(await readFile(join(dir, 'workspace-layout.invalid.json'), 'utf8')).toContain(
      '"version":1',
    )
  })
})
