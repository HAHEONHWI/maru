import { describe, expect, it } from 'vitest'
import { writeAccess } from '../../shared/memory'
import {
  deleteMemoryItem,
  listMemoryByType,
  loadAgentMemory,
  migrateAgentMemory,
  parseAgentFile,
  saveAgentMemory,
} from './memory'

const HASH_A = 'a'.repeat(64)
const HASH_B = 'b'.repeat(64)

type Handler = (params: Record<string, unknown>) => unknown

function gateway(handlers: Record<string, Handler>) {
  const requests: { method: string; params: Record<string, unknown> }[] = []
  return {
    requests,
    request(method: string, params?: unknown) {
      const record = (params ?? {}) as Record<string, unknown>
      requests.push({ method, params: record })
      const handler = handlers[method]
      if (!handler) return Promise.reject(new Error(`unexpected ${method}`))
      try {
        return Promise.resolve(handler(record))
      } catch (error) {
        return Promise.reject(error)
      }
    },
  }
}

const file = (name: string, content: string, hash: string | null, missing = false) => ({
  name,
  path: `/workspace/${name}`,
  missing,
  content,
  hash: hash ?? undefined,
  updatedAtMs: missing ? undefined : 1,
})

describe('writeAccess', () => {
  it('allows writes when operator.admin is present', () => {
    expect(writeAccess(['operator.read', 'operator.admin'])).toEqual({ canWrite: true })
  })

  it('explains read-only when only operator.write is present', () => {
    const access = writeAccess(['operator.read', 'operator.write'])
    expect(access.canWrite).toBe(false)
    if (!access.canWrite) expect(access.reason).toMatch(/operator\.admin/)
  })

  it('explains read-only when only operator.read is present', () => {
    const access = writeAccess(['operator.read'])
    expect(access.canWrite).toBe(false)
    if (!access.canWrite) expect(access.reason).toMatch(/operator\.read only/)
  })
})

describe('parseAgentFile', () => {
  it('maps a Gateway get result into a MemoryFile', () => {
    expect(
      parseAgentFile('USER.md', {
        agentId: 'chief',
        workspace: '/ws',
        file: file('USER.md', 'Call me Test Person.', HASH_A),
      }),
    ).toMatchObject({
      name: 'USER.md',
      kind: 'profile',
      content: 'Call me Test Person.',
      hash: HASH_A,
      missing: false,
      updatedAtMs: 1,
      memoryType: 'profile',
      size: 'Call me Test Person.'.length,
    })
  })

  it('treats a missing file as empty content', () => {
    expect(
      parseAgentFile('MEMORY.md', {
        file: { name: 'MEMORY.md', path: '/ws/MEMORY.md', missing: true },
      }),
    ).toMatchObject({
      name: 'MEMORY.md',
      kind: 'notes',
      content: '',
      missing: true,
      hash: null,
      memoryType: 'facts',
    })
  })
})

describe('loadAgentMemory', () => {
  it('loads profile, notes, and recent journal files', async () => {
    const bridge = gateway({
      'agents.files.list': () => ({
        agentId: 'chief',
        workspace: '/ws/chief',
        files: [
          file('USER.md', '', HASH_A),
          file('MEMORY.md', '', HASH_A),
          file('memory/2030-01-10.md', '', HASH_A),
          file('memory/2030-01-03.md', '', HASH_A),
          file('AGENTS.md', '', HASH_A),
        ],
      }),
      'agents.files.get': (params) => ({
        agentId: 'chief',
        workspace: '/ws/chief',
        file: file(
          String(params.name),
          params.name === 'USER.md'
            ? 'Prefer short answers.'
            : params.name === 'MEMORY.md'
              ? '- Staging host is test-box. (2030-01-01)'
              : '- 09:00 briefing ok',
          HASH_A,
        ),
      }),
    })

    const snapshot = await loadAgentMemory(bridge, 'chief', ['operator.read', 'operator.admin'])
    expect(snapshot.workspace).toBe('/ws/chief')
    expect(snapshot.access).toEqual({ canWrite: true })
    expect(snapshot.profile.content).toBe('Prefer short answers.')
    expect(snapshot.notes.content).toContain('test-box')
    expect(snapshot.journals.map((j) => j.name)).toEqual([
      'memory/2030-01-10.md',
      'memory/2030-01-03.md',
    ])
    expect(
      bridge.requests.filter((r) => r.method === 'agents.files.get').map((r) => r.params.name),
    ).toEqual(['USER.md', 'MEMORY.md', 'memory/2030-01-10.md', 'memory/2030-01-03.md'])
  })

  it('marks the snapshot read-only when write scope is missing', async () => {
    const bridge = gateway({
      'agents.files.list': () => ({ agentId: 'chief', workspace: '/ws', files: [] }),
      'agents.files.get': (params) => ({
        file: { name: String(params.name), path: `/ws/${String(params.name)}`, missing: true },
      }),
    })
    const snapshot = await loadAgentMemory(bridge, 'chief', ['operator.read'])
    expect(snapshot.access.canWrite).toBe(false)
    if (!snapshot.access.canWrite) expect(snapshot.access.reason).toMatch(/Read-only/)
  })
})

describe('saveAgentMemory', () => {
  it('writes with expectedHash and returns the new file', async () => {
    const bridge = gateway({
      'agents.files.get': () => ({
        file: file('MEMORY.md', '- old note', HASH_A),
      }),
      'agents.files.set': (params) => {
        expect(params).toMatchObject({
          agentId: 'chief',
          name: 'MEMORY.md',
          content: '- new note',
          expectedHash: HASH_A,
        })
        return {
          ok: true,
          agentId: 'chief',
          workspace: '/ws',
          file: file('MEMORY.md', '- new note', HASH_B),
        }
      },
    })
    const result = await saveAgentMemory(
      bridge,
      { agentId: 'chief', name: 'MEMORY.md', content: '- new note', expectedHash: HASH_A },
      ['operator.admin'],
    )
    expect(result).toMatchObject({
      ok: true,
      file: {
        name: 'MEMORY.md',
        kind: 'notes',
        content: '- new note',
        hash: HASH_B,
        missing: false,
        updatedAtMs: 1,
        memoryType: 'facts',
      },
    })
  })

  it('detects a conflict when the server hash changed before set', async () => {
    const bridge = gateway({
      'agents.files.get': () => ({ file: file('USER.md', 'Call me Other.', HASH_B) }),
    })
    const result = await saveAgentMemory(
      bridge,
      { agentId: 'chief', name: 'USER.md', content: 'Call me Test Person.', expectedHash: HASH_A },
      ['operator.admin'],
    )
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.code).toBe('conflict')
      if (result.code === 'conflict') expect(result.file.hash).toBe(HASH_B)
    }
    expect(bridge.requests.some((r) => r.method === 'agents.files.set')).toBe(false)
  })

  it('uses expectedMissing when creating a new file', async () => {
    const bridge = gateway({
      'agents.files.get': () => ({
        file: { name: 'MEMORY.md', path: '/ws/MEMORY.md', missing: true },
      }),
      'agents.files.set': (params) => {
        expect(params.expectedMissing).toBe(true)
        expect(params.expectedHash).toBeUndefined()
        return {
          ok: true,
          agentId: 'chief',
          workspace: '/ws',
          file: file('MEMORY.md', '- first', HASH_A),
        }
      },
    })
    const result = await saveAgentMemory(
      bridge,
      { agentId: 'chief', name: 'MEMORY.md', content: '- first', expectedHash: null },
      ['operator.admin'],
    )
    expect(result.ok).toBe(true)
  })

  it('refuses to save without operator.admin', async () => {
    const bridge = gateway({})
    const result = await saveAgentMemory(
      bridge,
      { agentId: 'chief', name: 'USER.md', content: 'x', expectedHash: null },
      ['operator.read', 'operator.write'],
    )
    expect(result).toMatchObject({ ok: false, code: 'forbidden' })
    expect(bridge.requests).toEqual([])
  })

  it('maps a Gateway MISSING_SCOPE error to forbidden', async () => {
    const bridge = gateway({
      'agents.files.get': () => ({ file: file('USER.md', 'old', HASH_A) }),
      'agents.files.set': () => {
        throw Object.assign(new Error('forbidden'), {
          details: {
            code: 'MISSING_SCOPE',
            missingScope: 'operator.admin',
            requiredScopes: ['operator.admin'],
          },
        })
      },
    })
    const result = await saveAgentMemory(
      bridge,
      { agentId: 'chief', name: 'USER.md', content: 'new', expectedHash: HASH_A },
      ['operator.admin'],
    )
    expect(result).toMatchObject({ ok: false, code: 'forbidden' })
  })
})

describe('listMemoryByType', () => {
  it('lists episodic days from agents.files.list', async () => {
    const bridge = gateway({
      'agents.files.list': () => ({
        agentId: 'chief',
        workspace: '/ws',
        files: [
          file('USER.md', '', HASH_A),
          file('memory/2030-01-10.md', 'day', HASH_A),
          file('memory/2030-01-03.md', 'earlier', HASH_A),
        ],
      }),
    })
    const listed = await listMemoryByType(bridge, 'chief', 'episodic')
    expect(listed.gap).toBeNull()
    expect(listed.items.map((item) => item.name)).toEqual([
      'memory/2030-01-10.md',
      'memory/2030-01-03.md',
    ])
  })

  it('returns an allowlist gap for artifacts', async () => {
    const bridge = gateway({})
    const listed = await listMemoryByType(bridge, 'chief', 'artifacts-cache')
    expect(listed.items).toEqual([])
    expect(listed.gap).toBe('allowlist')
  })
})

describe('deleteMemoryItem', () => {
  it('clears an allowlisted file via agents.files.set', async () => {
    const bridge = gateway({
      'agents.files.get': () => ({ file: file('MEMORY.md', '- note', HASH_A) }),
      'agents.files.set': (params) => {
        expect(params.content).toBe('')
        return {
          ok: true,
          agentId: 'chief',
          workspace: '/ws',
          file: file('MEMORY.md', '', HASH_B),
        }
      },
    })
    const result = await deleteMemoryItem(
      bridge,
      { agentId: 'chief', name: 'MEMORY.md', expectedHash: HASH_A },
      ['operator.admin'],
    )
    expect(result).toMatchObject({ ok: true, cleared: true })
  })

  it('refuses artifacts until a workspace delete RPC exists', async () => {
    const bridge = gateway({})
    const result = await deleteMemoryItem(
      bridge,
      { agentId: 'chief', name: 'artifacts/cache/tmp.bin', expectedHash: null },
      ['operator.admin'],
    )
    expect(result).toMatchObject({ ok: false, code: 'unsupported', gap: 'allowlist' })
  })
})

describe('migrateAgentMemory', () => {
  it('copies legacy files to target paths when the Gateway accepts them', async () => {
    const files = new Map<string, ReturnType<typeof file>>([
      ['USER.md', file('USER.md', 'Call me Test Person.', HASH_A)],
      ['MEMORY.md', file('MEMORY.md', '- fact', HASH_A)],
      ['memory/2030-01-10.md', file('memory/2030-01-10.md', '- day', HASH_A)],
    ])
    const bridge = gateway({
      'agents.files.list': () => ({
        agentId: 'chief',
        workspace: '/ws',
        files: [...files.values()].map((entry) => ({
          name: entry.name,
          path: entry.path,
          missing: false,
          hash: entry.hash,
          size: entry.content.length,
        })),
      }),
      'agents.files.get': (params) => {
        const name = String(params.name)
        const existing = files.get(name)
        if (existing) return { file: existing }
        return {
          file: { name, path: `/ws/${name}`, missing: true },
        }
      },
      'agents.files.set': (params) => {
        const name = String(params.name)
        const next = file(name, String(params.content), HASH_B)
        files.set(name, next)
        return { ok: true, agentId: 'chief', workspace: '/ws', file: next }
      },
    })
    const result = await migrateAgentMemory(bridge, 'chief', ['operator.admin'])
    expect(result).toMatchObject({ ok: true })
    if ('ok' in result && result.ok) {
      expect(result.copied).toEqual(
        expect.arrayContaining([
          { from: 'USER.md', to: 'memory/profile.md' },
          { from: 'MEMORY.md', to: 'memory/facts.md' },
          { from: 'memory/2030-01-10.md', to: 'memory/episodic/2030-01-10.md' },
        ]),
      )
      expect(files.has('USER.md')).toBe(true)
      expect(files.get('USER.md')?.content).toBe('Call me Test Person.')
    }
  })

  it('records allowlist gaps when target paths are rejected', async () => {
    const bridge = gateway({
      'agents.files.list': () => ({
        agentId: 'chief',
        workspace: '/ws',
        files: [file('USER.md', 'Call me Test Person.', HASH_A)],
      }),
      'agents.files.get': (params) => {
        if (params.name === 'USER.md')
          return { file: file('USER.md', 'Call me Test Person.', HASH_A) }
        throw new Error('name not allowed by allowlist')
      },
    })
    const result = await migrateAgentMemory(bridge, 'chief', ['operator.admin'])
    expect(result).toMatchObject({ ok: true })
    if ('ok' in result && result.ok) {
      expect(result.copied).toEqual([])
      expect(result.gaps).toContain('allowlist')
      expect(result.skipped[0]?.to).toBe('memory/profile.md')
    }
  })
})
