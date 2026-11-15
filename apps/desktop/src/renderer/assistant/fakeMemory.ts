import type { MemoryApi, MemoryFile, MemorySaveInput, MemorySnapshot } from '../../shared/memory'

const HASH = (n: number) => n.toString(16).padStart(64, '0')

type MutableSnapshot = {
  agentId: string
  workspace: string | null
  access: MemorySnapshot['access']
  profile: MemoryFile
  notes: MemoryFile
  journals: MemoryFile[]
}

function file(name: string, kind: MemoryFile['kind'], content: string, hash: string): MemoryFile {
  return {
    name,
    kind,
    content,
    hash,
    missing: false,
    updatedAtMs: Date.now() - 60_000,
  }
}

const seeds: Record<string, MutableSnapshot> = {
  chief: {
    agentId: 'chief',
    workspace: '/workspace/chief',
    access: { canWrite: true },
    profile: file(
      'USER.md',
      'profile',
      [
        '# Profile',
        '',
        'Call the user Test Person.',
        'Prefer short answers in plain language.',
        '<!-- observed: 2030-01-01 | status: active -->',
        '',
      ].join('\n'),
      HASH(1),
    ),
    notes: file(
      'MEMORY.md',
      'notes',
      [
        '# Memory',
        '',
        '- Staging server hostname is test-box. (2030-01-01)',
        '- Weekly plan draft is due Wednesday. (2030-01-10)',
        '',
      ].join('\n'),
      HASH(2),
    ),
    journals: [
      file(
        'memory/2030-01-10.md',
        'journal',
        '- 09:00 weekly-brief exit 0 12s: Sent the morning summary.\n',
        HASH(3),
      ),
      file(
        'memory/2030-01-03.md',
        'journal',
        '- 18:30 sync exit 0 4s: Refreshed the parts list.\n',
        HASH(4),
      ),
    ],
  },
}

function snapshotFor(agentId: string): MutableSnapshot {
  const seeded = seeds[agentId]
  if (seeded) return structuredClone(seeded)
  return {
    agentId,
    workspace: `/workspace/${agentId}`,
    access: { canWrite: true },
    profile: {
      name: 'USER.md',
      kind: 'profile',
      content: '',
      hash: null,
      missing: true,
      updatedAtMs: null,
    },
    notes: {
      name: 'MEMORY.md',
      kind: 'notes',
      content: '',
      hash: null,
      missing: true,
      updatedAtMs: null,
    },
    journals: [],
  }
}

/** Synthetic Gateway memory for browser preview / ?fake=1. */
export function createFakeMemory(): MemoryApi {
  const store = new Map<string, MutableSnapshot>()

  const get = (agentId: string) => {
    const existing = store.get(agentId)
    if (existing) return existing
    const created = snapshotFor(agentId)
    store.set(agentId, created)
    return created
  }

  return {
    async load(agentId) {
      return structuredClone(get(agentId))
    },
    async save(input: MemorySaveInput) {
      const current = get(input.agentId)
      const target =
        input.name === 'USER.md'
          ? current.profile
          : input.name === 'MEMORY.md'
            ? current.notes
            : current.journals.find((journal) => journal.name === input.name)
      if (!target) {
        return { ok: false, code: 'error', reason: `Unknown file ${input.name}` }
      }
      const expected = input.expectedHash
      const serverHash = target.missing ? null : target.hash
      if (expected !== serverHash) {
        return { ok: false, code: 'conflict', file: structuredClone(target) }
      }
      const next: MemoryFile = {
        ...target,
        content: input.content,
        missing: false,
        hash: HASH(Date.now() % 0xfffff),
        updatedAtMs: Date.now(),
      }
      if (input.name === 'USER.md') current.profile = next
      else if (input.name === 'MEMORY.md') current.notes = next
      else {
        current.journals = current.journals.map((journal) =>
          journal.name === input.name ? next : journal,
        )
      }
      store.set(input.agentId, current)
      return { ok: true, file: structuredClone(next) }
    },
  }
}
