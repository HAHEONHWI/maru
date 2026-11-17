/** Agent workspace memory files (spec 0004 + 0020). */

import type { MemoryType, TurnLoadingAssessment, GatewayMemoryGap } from './memory-layout'

export {
  MEMORY_TURN_BUDGET_CHARS,
  MEMORY_PROFILE_SOFT_CAP_CHARS,
  MEMORY_FACTS_SOFT_CAP_CHARS,
  MEMORY_BUDGET_WARN_RATIO,
  MEMORY_CANONICAL,
  MEMORY_TARGET,
  assessTurnLoading,
  classifyMemoryPath,
  memoryTypeOfPath,
  canonicalPathForType,
  targetPathForType,
  planMemoryMigration,
  typeReachableViaAgentsFiles,
  gapForUnreachableType,
  type MemoryType,
  type MemoryPathKind,
  type TurnLoadingPart,
  type TurnLoadingAssessment,
  type MigrationPlanItem,
  type GatewayMemoryGap,
} from './memory-layout'

export const MEMORY_PROFILE_NAME = 'USER.md'
export const MEMORY_NOTES_NAME = 'MEMORY.md'
export const MEMORY_JOURNAL_PREFIX = 'memory/'

/** Gateway scope required by `agents.files.set` in @openclaw/gateway-protocol. */
export const MEMORY_WRITE_SCOPE = 'operator.admin'

/** Legacy rail kinds (spec 0004). Prefer MemoryType for Settings → Memory. */
export type MemoryFileKind = 'profile' | 'notes' | 'journal'

export type MemoryFile = {
  readonly name: string
  readonly kind: MemoryFileKind
  readonly content: string
  /** SHA-256 hex from the Gateway, or null when the file is missing. */
  readonly hash: string | null
  readonly missing: boolean
  readonly updatedAtMs: number | null
  readonly size?: number | null
  /** Spec 0020 type when classified. */
  readonly memoryType?: MemoryType | null
}

export type MemoryAccess =
  { readonly canWrite: true } | { readonly canWrite: false; readonly reason: string }

export type MemorySnapshot = {
  readonly agentId: string
  readonly workspace: string | null
  readonly access: MemoryAccess
  readonly profile: MemoryFile
  readonly notes: MemoryFile
  readonly journals: readonly MemoryFile[]
  /** Spec 0020: budget assessment for profile + facts (no active task). */
  readonly loading?: TurnLoadingAssessment
  /** Gaps discovered while listing (allowlist, no delete, …). */
  readonly gaps?: readonly GatewayMemoryGap[]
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

export type MemoryItemSummary = {
  readonly name: string
  readonly type: MemoryType
  readonly size: number | null
  readonly updatedAtMs: number | null
  readonly missing: boolean
  readonly hash: string | null
}

export type MemoryTypeList = {
  readonly agentId: string
  readonly type: MemoryType
  readonly items: readonly MemoryItemSummary[]
  /** When the Gateway cannot list this type's tree. */
  readonly gap: GatewayMemoryGap | null
  readonly totalBytes: number
}

export type MemoryDeleteInput = {
  readonly agentId: string
  readonly name: string
  /** Hash from the loaded item; null when missing. */
  readonly expectedHash: string | null
  /**
   * "Delete" today overwrites allowlisted files with empty content.
   * True unlink needs Gateway `agents.files.delete` (spec 0020 gap).
   */
  readonly mode?: 'clear'
}

export type MemoryDeleteResult =
  | { readonly ok: true; readonly file: MemoryFile; readonly cleared: true }
  | { readonly ok: false; readonly code: 'conflict'; readonly file: MemoryFile }
  | { readonly ok: false; readonly code: 'forbidden'; readonly reason: string }
  | {
      readonly ok: false
      readonly code: 'unsupported'
      readonly gap: GatewayMemoryGap
      readonly reason: string
    }
  | { readonly ok: false; readonly code: 'error'; readonly reason: string }

export type MemoryDeleteTypeInput = {
  readonly agentId: string
  readonly type: MemoryType
}

export type MemoryDeleteTypeResult =
  | {
      readonly ok: true
      readonly cleared: readonly string[]
      readonly skipped: readonly { name: string; reason: string }[]
    }
  | { readonly ok: false; readonly code: 'forbidden'; readonly reason: string }
  | {
      readonly ok: false
      readonly code: 'unsupported'
      readonly gap: GatewayMemoryGap
      readonly reason: string
    }
  | { readonly ok: false; readonly code: 'error'; readonly reason: string }

export type MemoryMigrateResult = {
  readonly ok: true
  readonly copied: readonly { from: string; to: string }[]
  readonly skipped: readonly { from: string; to: string; reason: string }[]
  readonly gaps: readonly GatewayMemoryGap[]
}

export interface MemoryApi {
  load(agentId: string): Promise<MemorySnapshot | { error: string }>
  save(input: MemorySaveInput): Promise<MemorySaveResult>
  /** List items for one Maru type (allowlisted paths + gaps). */
  listByType(agentId: string, type: MemoryType): Promise<MemoryTypeList | { error: string }>
  /** Read one workspace-relative file via agents.files.get. */
  read(agentId: string, name: string): Promise<MemoryFile | { error: string }>
  /** Clear (overwrite empty) one allowlisted file — not a true unlink. */
  deleteItem(input: MemoryDeleteInput): Promise<MemoryDeleteResult>
  /** Clear every listed item of a type that agents.files can reach. */
  deleteType(input: MemoryDeleteTypeInput): Promise<MemoryDeleteTypeResult>
  /** Non-destructive copy from legacy paths to target layout when writable. */
  migrate(agentId: string): Promise<MemoryMigrateResult | { error: string }>
  /** Budget for profile + facts (+ optional active task files). */
  assessLoading(
    agentId: string,
    activeTask?: { briefName: string; decisionsName: string } | null,
  ): Promise<TurnLoadingAssessment | { error: string }>
}

export const MEMORY_CHANNELS = {
  load: 'memory:load',
  save: 'memory:save',
  listByType: 'memory:list-by-type',
  read: 'memory:read',
  deleteItem: 'memory:delete-item',
  deleteType: 'memory:delete-type',
  migrate: 'memory:migrate',
  assessLoading: 'memory:assess-loading',
} as const

export function memoryFileKind(name: string): MemoryFileKind | null {
  if (name === MEMORY_PROFILE_NAME) return 'profile'
  if (name === MEMORY_NOTES_NAME) return 'notes'
  // Legacy rail journals are flat daily files only (spec 0004).
  if (/^memory\/\d{4}-\d{2}-\d{2}(?:-[^.]+)?\.md$/.test(name)) return 'journal'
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
      reason: 'Read-only: this connection has operator.read only. Saving needs operator.admin.',
    }
  }
  return {
    canWrite: false,
    reason: 'Read-only: the Gateway did not grant a write scope for agent files.',
  }
}
