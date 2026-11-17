import {
  assessTurnLoading,
  gapForUnreachableType,
  memoryTypeOfPath,
  planMemoryMigration,
  typeReachableViaAgentsFiles,
  type MemoryApi,
  type MemoryDeleteInput,
  type MemoryDeleteTypeInput,
  type MemoryFile,
  type MemoryItemSummary,
  type MemorySaveInput,
  type MemorySnapshot,
  type MemoryType,
  type MemoryTypeList,
} from '../../shared/memory'

const HASH = (n: number) => n.toString(16).padStart(64, '0')

type MutableSnapshot = {
  agentId: string
  workspace: string | null
  access: MemorySnapshot['access']
  profile: MemoryFile
  notes: MemoryFile
  journals: MemoryFile[]
  extras: MemoryFile[]
}

function file(name: string, kind: MemoryFile['kind'], content: string, hash: string): MemoryFile {
  return {
    name,
    kind,
    content,
    hash,
    missing: false,
    updatedAtMs: Date.now() - 60_000,
    size: content.length,
    memoryType: memoryTypeOfPath(name),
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
    extras: [],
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
      size: null,
      memoryType: 'profile',
    },
    notes: {
      name: 'MEMORY.md',
      kind: 'notes',
      content: '',
      hash: null,
      missing: true,
      updatedAtMs: null,
      size: null,
      memoryType: 'facts',
    },
    journals: [],
    extras: [],
  }
}

function allFiles(current: MutableSnapshot): MemoryFile[] {
  return [current.profile, current.notes, ...current.journals, ...current.extras]
}

function findFile(current: MutableSnapshot, name: string): MemoryFile | null {
  return allFiles(current).find((entry) => entry.name === name) ?? null
}

function writeFile(current: MutableSnapshot, next: MemoryFile): void {
  if (next.name === 'USER.md' || next.name === 'memory/profile.md') {
    if (next.name === 'USER.md') current.profile = next
    else {
      const index = current.extras.findIndex((entry) => entry.name === next.name)
      if (index >= 0) current.extras[index] = next
      else current.extras.push(next)
    }
    return
  }
  if (next.name === 'MEMORY.md' || next.name === 'memory/facts.md') {
    if (next.name === 'MEMORY.md') current.notes = next
    else {
      const index = current.extras.findIndex((entry) => entry.name === next.name)
      if (index >= 0) current.extras[index] = next
      else current.extras.push(next)
    }
    return
  }
  const journalIndex = current.journals.findIndex((entry) => entry.name === next.name)
  if (journalIndex >= 0) {
    current.journals[journalIndex] = next
    return
  }
  if (memoryTypeOfPath(next.name) === 'episodic') {
    current.journals.push(next)
    return
  }
  const extraIndex = current.extras.findIndex((entry) => entry.name === next.name)
  if (extraIndex >= 0) current.extras[extraIndex] = next
  else current.extras.push(next)
}

function toList(agentId: string, type: MemoryType, files: MemoryFile[]): MemoryTypeList {
  if (!typeReachableViaAgentsFiles(type) && type !== 'history') {
    return {
      agentId,
      type,
      items: [],
      gap: gapForUnreachableType(type),
      totalBytes: 0,
    }
  }
  const items: MemoryItemSummary[] = files
    .filter((entry) => memoryTypeOfPath(entry.name) === type)
    .map((entry) => ({
      name: entry.name,
      type,
      size: entry.size ?? entry.content.length,
      updatedAtMs: entry.updatedAtMs,
      missing: entry.missing,
      hash: entry.hash,
    }))
  return {
    agentId,
    type,
    items,
    gap: type === 'history' && items.length === 0 ? 'history-local-only' : null,
    totalBytes: items.reduce((sum, item) => sum + (item.size ?? 0), 0),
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
      const current = get(agentId)
      const loading = assessTurnLoading({
        profile: { name: current.profile.name, content: current.profile.content },
        facts: { name: current.notes.name, content: current.notes.content },
      })
      return {
        agentId: current.agentId,
        workspace: current.workspace,
        access: current.access,
        profile: structuredClone(current.profile),
        notes: structuredClone(current.notes),
        journals: structuredClone(current.journals),
        loading,
        gaps: ['no-delete', 'allowlist'],
      }
    },
    async save(input: MemorySaveInput) {
      const current = get(input.agentId)
      const target = findFile(current, input.name)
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
        size: input.content.length,
        memoryType: memoryTypeOfPath(input.name),
      }
      writeFile(current, next)
      store.set(input.agentId, current)
      return { ok: true, file: structuredClone(next) }
    },
    async listByType(agentId, type) {
      return toList(agentId, type, allFiles(get(agentId)))
    },
    async read(agentId, name) {
      const target = findFile(get(agentId), name)
      if (!target) {
        return {
          name,
          kind: 'notes',
          content: '',
          hash: null,
          missing: true,
          updatedAtMs: null,
          size: null,
          memoryType: memoryTypeOfPath(name),
        }
      }
      return structuredClone(target)
    },
    async deleteItem(input: MemoryDeleteInput) {
      const result = await this.save({
        agentId: input.agentId,
        name: input.name,
        content: '',
        expectedHash: input.expectedHash,
      })
      if (!result.ok) return result
      return { ok: true, file: result.file, cleared: true }
    },
    async deleteType(input: MemoryDeleteTypeInput) {
      const listed = await this.listByType(input.agentId, input.type)
      if ('error' in listed) return { ok: false, code: 'error', reason: listed.error }
      if (listed.gap && listed.items.length === 0) {
        return {
          ok: false,
          code: 'unsupported',
          gap: listed.gap,
          reason: `Cannot clear ${input.type} without a Gateway workspace file RPC.`,
        }
      }
      const cleared: string[] = []
      const skipped: { name: string; reason: string }[] = []
      for (const item of listed.items) {
        if (item.missing) continue
        const result = await this.deleteItem({
          agentId: input.agentId,
          name: item.name,
          expectedHash: item.hash,
        })
        if (result.ok) cleared.push(item.name)
        else skipped.push({ name: item.name, reason: result.code })
      }
      return { ok: true, cleared, skipped }
    },
    async migrate(agentId) {
      const current = get(agentId)
      const names = allFiles(current).map((entry) => entry.name)
      const plan = planMemoryMigration(names)
      const copied: { from: string; to: string }[] = []
      const skipped: { from: string; to: string; reason: string }[] = []
      for (const step of plan) {
        const source = findFile(current, step.from)
        if (!source || source.missing || source.content === '') {
          skipped.push({ from: step.from, to: step.to, reason: 'source empty or missing' })
          continue
        }
        const existing = findFile(current, step.to)
        if (existing && !existing.missing && existing.content !== '') {
          skipped.push({ from: step.from, to: step.to, reason: 'target already present' })
          continue
        }
        writeFile(current, {
          name: step.to,
          kind: source.kind,
          content: source.content,
          hash: HASH(Date.now() % 0xfffff),
          missing: false,
          updatedAtMs: Date.now(),
          size: source.content.length,
          memoryType: memoryTypeOfPath(step.to),
        })
        copied.push({ from: step.from, to: step.to })
      }
      store.set(agentId, current)
      return { ok: true, copied, skipped, gaps: [] }
    },
    async assessLoading(agentId, activeTask = null) {
      const current = get(agentId)
      let brief = null
      let decisions = null
      if (activeTask) {
        const briefFile = findFile(current, activeTask.briefName)
        const decisionsFile = findFile(current, activeTask.decisionsName)
        if (briefFile && !briefFile.missing) {
          brief = { name: briefFile.name, content: briefFile.content }
        }
        if (decisionsFile && !decisionsFile.missing) {
          decisions = { name: decisionsFile.name, content: decisionsFile.content }
        }
      }
      return assessTurnLoading({
        profile: { name: current.profile.name, content: current.profile.content },
        facts: { name: current.notes.name, content: current.notes.content },
        brief,
        decisions,
      })
    },
  }
}
