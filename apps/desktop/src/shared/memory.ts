/** Agent workspace memory files shown in the Memory rail tab (spec 0004). */

export const MEMORY_PROFILE_NAME = 'USER.md'
export const MEMORY_NOTES_NAME = 'MEMORY.md'
export const MEMORY_JOURNAL_PREFIX = 'memory/'

/** Gateway scope required by `agents.files.set` in @openclaw/gateway-protocol. */
export const MEMORY_WRITE_SCOPE = 'operator.admin'

export type MemoryFileKind = 'profile' | 'notes' | 'journal'

export type MemoryFile = {
  readonly name: string
  readonly kind: MemoryFileKind
  readonly content: string
  /** SHA-256 hex from the Gateway, or null when the file is missing. */
  readonly hash: string | null
  readonly missing: boolean
  readonly updatedAtMs: number | null
}

export type MemoryAccess =
  | { readonly canWrite: true }
  | { readonly canWrite: false; readonly reason: string }

export type MemorySnapshot = {
  readonly agentId: string
  readonly workspace: string | null
  readonly access: MemoryAccess
  readonly profile: MemoryFile
  readonly notes: MemoryFile
  readonly journals: readonly MemoryFile[]
}

export type MemorySaveInput = {
  readonly agentId: string
  readonly name: string
  readonly content: string
  /** Hash from the loaded snapshot; null when the file was missing. */
  readonly expectedHash: string | null
}

export type MemorySaveResult =
  | { readonly ok: true; readonly file: MemoryFile }
  | { readonly ok: false; readonly code: 'conflict'; readonly file: MemoryFile }
  | { readonly ok: false; readonly code: 'forbidden'; readonly reason: string }
  | { readonly ok: false; readonly code: 'error'; readonly reason: string }

export interface MemoryApi {
  load(agentId: string): Promise<MemorySnapshot | { error: string }>
  save(input: MemorySaveInput): Promise<MemorySaveResult>
}

export const MEMORY_CHANNELS = {
  load: 'memory:load',
  save: 'memory:save',
} as const

export function memoryFileKind(name: string): MemoryFileKind | null {
  if (name === MEMORY_PROFILE_NAME) return 'profile'
  if (name === MEMORY_NOTES_NAME) return 'notes'
  if (
    name.startsWith(MEMORY_JOURNAL_PREFIX) &&
    /^memory\/\d{4}-\d{2}-\d{2}\.md$/.test(name)
  ) {
    return 'journal'
  }
  return null
}

export function writeAccess(scopes: readonly string[]): MemoryAccess {
  if (scopes.includes(MEMORY_WRITE_SCOPE)) return { canWrite: true }
  if (scopes.includes('operator.write') && !scopes.includes(MEMORY_WRITE_SCOPE)) {
    return {
      canWrite: false,
      reason:
        'Read-only: the Gateway granted operator.write, but saving agent files needs operator.admin.',
    }
  }
  if (scopes.includes('operator.read')) {
    return {
      canWrite: false,
      reason:
        'Read-only: this connection has operator.read only. Saving needs operator.admin.',
    }
  }
  return {
    canWrite: false,
    reason: 'Read-only: the Gateway did not grant a write scope for agent files.',
  }
}
