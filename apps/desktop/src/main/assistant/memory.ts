import {
  MEMORY_JOURNAL_PREFIX,
  MEMORY_NOTES_NAME,
  MEMORY_PROFILE_NAME,
  assessTurnLoading,
  gapForUnreachableType,
  memoryFileKind,
  memoryTypeOfPath,
  planMemoryMigration,
  typeReachableViaAgentsFiles,
  writeAccess,
  type GatewayMemoryGap,
  type MemoryDeleteInput,
  type MemoryDeleteResult,
  type MemoryDeleteTypeInput,
  type MemoryDeleteTypeResult,
  type MemoryFile,
  type MemoryItemSummary,
  type MemoryMigrateResult,
  type MemorySaveInput,
  type MemorySaveResult,
  type MemorySnapshot,
  type MemoryType,
  type MemoryTypeList,
  type TurnLoadingAssessment,
} from '../../shared/memory'

export type MemoryGateway = {
  request(method: string, params?: unknown): Promise<unknown>
}

const JOURNAL_LIMIT = 7

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isMissingScope(error: unknown): boolean {
  const message = errorMessage(error)
  if (/MISSING_SCOPE|missing scope|operator\.admin/i.test(message)) return true
  if (!isRecord(error)) return false
  const details = error.details ?? error.data
  return isRecord(details) && details.code === 'MISSING_SCOPE'
}

function isConflict(error: unknown): boolean {
  const message = errorMessage(error)
  return /conflict|expectedHash|hash mismatch|precondition/i.test(message)
}

function isAllowlistRejection(error: unknown): boolean {
  const message = errorMessage(error)
  return /allowlist|not allowed|rejected|invalid.*name|unsupported.*file/i.test(message)
}

export function parseAgentFile(name: string, raw: unknown): MemoryFile {
  const legacyKind = memoryFileKind(name) ?? 'notes'
  const memoryType = memoryTypeOfPath(name)
  const file = isRecord(raw) && isRecord(raw.file) ? raw.file : isRecord(raw) ? raw : null
  if (!file) {
    return {
      name,
      kind: legacyKind,
      content: '',
      hash: null,
      missing: true,
      updatedAtMs: null,
      size: null,
      memoryType,
    }
  }
  const missing = file.missing === true
  const content = typeof file.content === 'string' ? file.content : ''
  const size = asNumber(file.size) ?? (missing ? null : content.length)
  return {
    name,
    kind: legacyKind,
    content,
    hash: asString(file.hash),
    missing,
    updatedAtMs: asNumber(file.updatedAtMs),
    size,
    memoryType,
  }
}

function emptyFile(name: string): MemoryFile {
  return {
    name,
    kind: memoryFileKind(name) ?? 'notes',
    content: '',
    hash: null,
    missing: true,
    updatedAtMs: null,
    size: null,
    memoryType: memoryTypeOfPath(name),
  }
}

type ListedEntry = {
  name: string
  size: number | null
  updatedAtMs: number | null
  hash: string | null
  missing: boolean
}

function listedEntries(list: unknown): ListedEntry[] {
  if (!isRecord(list) || !Array.isArray(list.files)) return []
  return list.files.flatMap((entry) => {
    if (!isRecord(entry)) return []
    const name = asString(entry.name)
    if (!name) return []
    return [
      {
        name,
        size: asNumber(entry.size),
        updatedAtMs: asNumber(entry.updatedAtMs),
        hash: asString(entry.hash),
        missing: entry.missing === true,
      },
    ]
  })
}

function journalNames(list: unknown): string[] {
  return listedEntries(list)
    .map((entry) => entry.name)
    .filter((name) => name.startsWith(MEMORY_JOURNAL_PREFIX))
    .filter((name) => memoryFileKind(name) === 'journal')
    .sort((a, b) => b.localeCompare(a))
    .slice(0, JOURNAL_LIMIT)
}

async function getFile(gateway: MemoryGateway, agentId: string, name: string): Promise<MemoryFile> {
  try {
    const result = await gateway.request('agents.files.get', { agentId, name })
    return parseAgentFile(name, result)
  } catch (error) {
    if (/not found|missing|ENOENT/i.test(errorMessage(error))) return emptyFile(name)
    throw error
  }
}

async function listFiles(
  gateway: MemoryGateway,
  agentId: string,
): Promise<{ workspace: string | null; entries: ListedEntry[]; listFailed: boolean }> {
  try {
    const listed = await gateway.request('agents.files.list', { agentId })
    const workspace =
      isRecord(listed) && typeof listed.workspace === 'string' ? listed.workspace : null
    return { workspace, entries: listedEntries(listed), listFailed: false }
  } catch {
    return { workspace: null, entries: [], listFailed: true }
  }
}

function toSummary(entry: ListedEntry, type: MemoryType): MemoryItemSummary {
  return {
    name: entry.name,
    type,
    size: entry.size,
    updatedAtMs: entry.updatedAtMs,
    missing: entry.missing,
    hash: entry.hash,
  }
}

export async function loadAgentMemory(
  gateway: MemoryGateway,
  agentId: string,
  scopes: readonly string[],
): Promise<MemorySnapshot> {
  const access = writeAccess(scopes)
  const { workspace, entries } = await listFiles(gateway, agentId)
  const names = [
    MEMORY_PROFILE_NAME,
    MEMORY_NOTES_NAME,
    ...journalNames({ files: entries.map((entry) => ({ name: entry.name })) }),
  ]
  const files = await Promise.all(names.map((name) => getFile(gateway, agentId, name)))
  const byName = new Map(files.map((file) => [file.name, file]))
  const profile = byName.get(MEMORY_PROFILE_NAME) ?? emptyFile(MEMORY_PROFILE_NAME)
  const notes = byName.get(MEMORY_NOTES_NAME) ?? emptyFile(MEMORY_NOTES_NAME)
  const loading = assessTurnLoading({
    profile: { name: profile.name, content: profile.content },
    facts: { name: notes.name, content: notes.content },
  })
  const gaps: GatewayMemoryGap[] = ['no-delete']
  if (!entries.some((entry) => memoryTypeOfPath(entry.name) === 'site')) {
    gaps.push('allowlist')
  }
  return {
    agentId,
    workspace,
    access,
    profile,
    notes,
    journals: names
      .slice(2)
      .map((name) => byName.get(name) ?? emptyFile(name))
      .filter((file) => !file.missing || file.content !== ''),
    loading,
    gaps,
  }
}

async function setFile(
  gateway: MemoryGateway,
  agentId: string,
  name: string,
  content: string,
  expectedHash: string | null,
): Promise<MemorySaveResult> {
  const params: Record<string, unknown> = { agentId, name, content }
  if (expectedHash === null) params.expectedMissing = true
  else params.expectedHash = expectedHash
  try {
    const result = await gateway.request('agents.files.set', params)
    return { ok: true, file: parseAgentFile(name, result) }
  } catch (error) {
    if (isMissingScope(error)) {
      return {
        ok: false,
        code: 'forbidden',
        reason:
          'Read-only: the Gateway rejected the write. Saving agent files needs operator.admin.',
      }
    }
    if (isConflict(error)) {
      try {
        const fresh = await getFile(gateway, agentId, name)
        return { ok: false, code: 'conflict', file: fresh }
      } catch {
        return { ok: false, code: 'conflict', file: emptyFile(name) }
      }
    }
    return { ok: false, code: 'error', reason: errorMessage(error) }
  }
}

export async function saveAgentMemory(
  gateway: MemoryGateway,
  input: MemorySaveInput,
  scopes: readonly string[],
): Promise<MemorySaveResult> {
  const access = writeAccess(scopes)
  if (!access.canWrite) return { ok: false, code: 'forbidden', reason: access.reason }

  let current: MemoryFile
  try {
    current = await getFile(gateway, input.agentId, input.name)
  } catch (error) {
    return { ok: false, code: 'error', reason: errorMessage(error) }
  }

  const expected = input.expectedHash
  const serverHash = current.missing ? null : current.hash
  if (expected !== serverHash) {
    return { ok: false, code: 'conflict', file: current }
  }

  return setFile(gateway, input.agentId, input.name, input.content, expected)
}

export async function listMemoryByType(
  gateway: MemoryGateway,
  agentId: string,
  type: MemoryType,
): Promise<MemoryTypeList> {
  if (!typeReachableViaAgentsFiles(type)) {
    return {
      agentId,
      type,
      items: [],
      gap: gapForUnreachableType(type),
      totalBytes: 0,
    }
  }

  const { entries } = await listFiles(gateway, agentId)
  const items = entries
    .filter((entry) => memoryTypeOfPath(entry.name) === type)
    .map((entry) => toSummary(entry, type))
    .sort((a, b) => (b.updatedAtMs ?? 0) - (a.updatedAtMs ?? 0) || b.name.localeCompare(a.name))

  const totalBytes = items.reduce((sum, item) => sum + (item.size ?? 0), 0)
  return { agentId, type, items, gap: null, totalBytes }
}

export async function readMemoryFile(
  gateway: MemoryGateway,
  agentId: string,
  name: string,
): Promise<MemoryFile | { error: string }> {
  try {
    return await getFile(gateway, agentId, name)
  } catch (error) {
    if (isAllowlistRejection(error)) {
      return {
        error: `Gateway allowlist rejected ${name}. Arbitrary workspace paths need a Gateway workspace file RPC (spec 0020).`,
      }
    }
    return { error: errorMessage(error) }
  }
}

export async function deleteMemoryItem(
  gateway: MemoryGateway,
  input: MemoryDeleteInput,
  scopes: readonly string[],
): Promise<MemoryDeleteResult> {
  const access = writeAccess(scopes)
  if (!access.canWrite) return { ok: false, code: 'forbidden', reason: access.reason }

  const type = memoryTypeOfPath(input.name)
  if (!type || !typeReachableViaAgentsFiles(type)) {
    return {
      ok: false,
      code: 'unsupported',
      gap: type ? gapForUnreachableType(type) : 'allowlist',
      reason:
        'Deleting this path needs a Gateway workspace delete RPC. agents.files.set can only clear allowlisted bootstrap/memory files.',
    }
  }

  let current: MemoryFile
  try {
    current = await getFile(gateway, input.agentId, input.name)
  } catch (error) {
    return { ok: false, code: 'error', reason: errorMessage(error) }
  }

  const expected = input.expectedHash
  const serverHash = current.missing ? null : current.hash
  if (expected !== serverHash) {
    return { ok: false, code: 'conflict', file: current }
  }

  const result = await setFile(gateway, input.agentId, input.name, '', expected)
  if (!result.ok) {
    if (result.code === 'conflict') return result
    if (result.code === 'forbidden') return result
    return { ok: false, code: 'error', reason: result.reason }
  }
  return { ok: true, file: result.file, cleared: true }
}

export async function deleteMemoryType(
  gateway: MemoryGateway,
  input: MemoryDeleteTypeInput,
  scopes: readonly string[],
): Promise<MemoryDeleteTypeResult> {
  const access = writeAccess(scopes)
  if (!access.canWrite) return { ok: false, code: 'forbidden', reason: access.reason }

  if (!typeReachableViaAgentsFiles(input.type)) {
    return {
      ok: false,
      code: 'unsupported',
      gap: gapForUnreachableType(input.type),
      reason: `Listing/clearing ${input.type} needs a Gateway workspace file RPC (spec 0020).`,
    }
  }

  const listed = await listMemoryByType(gateway, input.agentId, input.type)
  const cleared: string[] = []
  const skipped: { name: string; reason: string }[] = []

  for (const item of listed.items) {
    if (item.missing) continue
    const result = await deleteMemoryItem(
      gateway,
      { agentId: input.agentId, name: item.name, expectedHash: item.hash },
      scopes,
    )
    if (result.ok) cleared.push(item.name)
    else if (result.code === 'conflict') skipped.push({ name: item.name, reason: 'conflict' })
    else if (result.code === 'forbidden') return result
    else if (result.code === 'unsupported') skipped.push({ name: item.name, reason: result.reason })
    else skipped.push({ name: item.name, reason: result.reason })
  }

  return { ok: true, cleared, skipped }
}

export async function migrateAgentMemory(
  gateway: MemoryGateway,
  agentId: string,
  scopes: readonly string[],
): Promise<MemoryMigrateResult | { error: string }> {
  const access = writeAccess(scopes)
  if (!access.canWrite) {
    return { error: access.reason }
  }

  const { entries } = await listFiles(gateway, agentId)
  const plan = planMemoryMigration(entries.map((entry) => entry.name))
  const copied: { from: string; to: string }[] = []
  const skipped: { from: string; to: string; reason: string }[] = []
  const gaps: GatewayMemoryGap[] = []

  for (const step of plan) {
    let source: MemoryFile
    try {
      source = await getFile(gateway, agentId, step.from)
    } catch (error) {
      skipped.push({ from: step.from, to: step.to, reason: errorMessage(error) })
      continue
    }
    if (source.missing || source.content === '') {
      skipped.push({ from: step.from, to: step.to, reason: 'source empty or missing' })
      continue
    }

    let target: MemoryFile
    try {
      target = await getFile(gateway, agentId, step.to)
    } catch (error) {
      if (isAllowlistRejection(error)) {
        skipped.push({
          from: step.from,
          to: step.to,
          reason: 'Gateway allowlist rejected target path',
        })
        if (!gaps.includes('allowlist')) gaps.push('allowlist')
        continue
      }
      skipped.push({ from: step.from, to: step.to, reason: errorMessage(error) })
      continue
    }

    if (!target.missing && target.content !== '') {
      skipped.push({ from: step.from, to: step.to, reason: 'target already present' })
      continue
    }

    const write = await setFile(
      gateway,
      agentId,
      step.to,
      source.content,
      target.missing ? null : target.hash,
    )
    if (!write.ok) {
      if (write.code === 'error' && /allowlist|not allowed|rejected/i.test(write.reason)) {
        if (!gaps.includes('allowlist')) gaps.push('allowlist')
      }
      skipped.push({
        from: step.from,
        to: step.to,
        reason:
          write.code === 'forbidden'
            ? write.reason
            : write.code === 'conflict'
              ? 'conflict'
              : write.reason,
      })
      continue
    }
    copied.push({ from: step.from, to: step.to })
  }

  return { ok: true, copied, skipped, gaps }
}

export async function assessAgentLoading(
  gateway: MemoryGateway,
  agentId: string,
  activeTask?: { briefName: string; decisionsName: string } | null,
): Promise<TurnLoadingAssessment | { error: string }> {
  try {
    const profile = await getFile(gateway, agentId, MEMORY_PROFILE_NAME)
    const facts = await getFile(gateway, agentId, MEMORY_NOTES_NAME)
    let brief = null
    let decisions = null
    if (activeTask) {
      const briefFile = await getFile(gateway, agentId, activeTask.briefName).catch(() => null)
      const decisionsFile = await getFile(gateway, agentId, activeTask.decisionsName).catch(
        () => null,
      )
      if (briefFile && !briefFile.missing) {
        brief = { name: briefFile.name, content: briefFile.content }
      }
      if (decisionsFile && !decisionsFile.missing) {
        decisions = { name: decisionsFile.name, content: decisionsFile.content }
      }
    }
    return assessTurnLoading({
      profile: { name: profile.name, content: profile.content },
      facts: { name: facts.name, content: facts.content },
      brief,
      decisions,
    })
  } catch (error) {
    return { error: errorMessage(error) }
  }
}
