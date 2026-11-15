import {
  MEMORY_JOURNAL_PREFIX,
  MEMORY_NOTES_NAME,
  MEMORY_PROFILE_NAME,
  memoryFileKind,
  writeAccess,
  type MemoryFile,
  type MemorySaveInput,
  type MemorySaveResult,
  type MemorySnapshot,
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

export function parseAgentFile(name: string, raw: unknown): MemoryFile {
  const kind = memoryFileKind(name)
  if (!kind) {
    return {
      name,
      kind: 'notes',
      content: '',
      hash: null,
      missing: true,
      updatedAtMs: null,
    }
  }
  const file = isRecord(raw) && isRecord(raw.file) ? raw.file : isRecord(raw) ? raw : null
  if (!file) {
    return { name, kind, content: '', hash: null, missing: true, updatedAtMs: null }
  }
  const missing = file.missing === true
  return {
    name,
    kind,
    content: typeof file.content === 'string' ? file.content : '',
    hash: asString(file.hash),
    missing,
    updatedAtMs: asNumber(file.updatedAtMs),
  }
}

function emptyFile(name: string): MemoryFile {
  const kind = memoryFileKind(name) ?? 'notes'
  return { name, kind, content: '', hash: null, missing: true, updatedAtMs: null }
}

function journalNames(list: unknown): string[] {
  if (!isRecord(list) || !Array.isArray(list.files)) return []
  return list.files
    .map((entry) => (isRecord(entry) ? asString(entry.name) : null))
    .filter((name): name is string => !!name && name.startsWith(MEMORY_JOURNAL_PREFIX))
    .filter((name) => memoryFileKind(name) === 'journal')
    .sort((a, b) => b.localeCompare(a))
    .slice(0, JOURNAL_LIMIT)
}

async function getFile(gateway: MemoryGateway, agentId: string, name: string): Promise<MemoryFile> {
  try {
    const result = await gateway.request('agents.files.get', { agentId, name })
    return parseAgentFile(name, result)
  } catch (error) {
    // A missing bootstrap file may 404 depending on Gateway vintage; treat as empty.
    if (/not found|missing|ENOENT/i.test(errorMessage(error))) return emptyFile(name)
    throw error
  }
}

export async function loadAgentMemory(
  gateway: MemoryGateway,
  agentId: string,
  scopes: readonly string[],
): Promise<MemorySnapshot> {
  const access = writeAccess(scopes)
  const listed = await gateway.request('agents.files.list', { agentId }).catch(() => null)
  const workspace =
    isRecord(listed) && typeof listed.workspace === 'string' ? listed.workspace : null
  const names = [MEMORY_PROFILE_NAME, MEMORY_NOTES_NAME, ...journalNames(listed)]
  const files = await Promise.all(names.map((name) => getFile(gateway, agentId, name)))
  const byName = new Map(files.map((file) => [file.name, file]))
  return {
    agentId,
    workspace,
    access,
    profile: byName.get(MEMORY_PROFILE_NAME) ?? emptyFile(MEMORY_PROFILE_NAME),
    notes: byName.get(MEMORY_NOTES_NAME) ?? emptyFile(MEMORY_NOTES_NAME),
    journals: names
      .slice(2)
      .map((name) => byName.get(name) ?? emptyFile(name))
      .filter((file) => !file.missing || file.content !== ''),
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

  const params: Record<string, unknown> = {
    agentId: input.agentId,
    name: input.name,
    content: input.content,
  }
  if (expected === null) params.expectedMissing = true
  else params.expectedHash = expected

  try {
    const result = await gateway.request('agents.files.set', params)
    return { ok: true, file: parseAgentFile(input.name, result) }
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
        const fresh = await getFile(gateway, input.agentId, input.name)
        return { ok: false, code: 'conflict', file: fresh }
      } catch {
        return { ok: false, code: 'conflict', file: current }
      }
    }
    return { ok: false, code: 'error', reason: errorMessage(error) }
  }
}
