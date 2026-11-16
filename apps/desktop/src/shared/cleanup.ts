export type CleanupKind = 'worktree' | 'run-dir' | 'cache' | 'tmux-window'

export type CleanupRefuseReason =
  'dirty-worktree' | 'unpushed-commits' | 'no-upstream' | 'running-run' | 'too-new' | 'protected'

export interface CleanupItem {
  readonly id: string
  readonly kind: CleanupKind
  readonly path: string
  readonly bytes: number
  readonly ageDays: number
  readonly detail: string
  readonly refuse: CleanupRefuseReason | null
}

export interface CleanupPlan {
  readonly items: readonly CleanupItem[]
  readonly reclaimableBytes: number
  readonly refusedBytes: number
  readonly scannedAt: number
}

export interface CleanupSettings {
  /** Finished run dirs / caches older than this become candidates. */
  readonly maxAgeDays: number
  /** Auto-clean only runs when reclaimable bytes reach this (0 = any size). */
  readonly autoMinBytes: number
  readonly autoEnabled: boolean
  /** Hours between auto scans when enabled. */
  readonly autoIntervalHours: number
  /**
   * Repo roots whose `.claude/worktrees/*` folders are scanned.
   * Absolute paths or `~/…`. Empty means run dirs and tmux only.
   */
  readonly worktreeRoots: readonly string[]
}

export const CLEANUP_DEFAULTS: CleanupSettings = {
  maxAgeDays: 14,
  autoMinBytes: 500 * 1024 * 1024,
  autoEnabled: false,
  autoIntervalHours: 24,
  worktreeRoots: [],
}

export type CleanupApplyResult =
  | { readonly ok: true; readonly removed: readonly string[]; readonly bytes: number }
  | { readonly ok: false; readonly reason: string }

export const CLEANUP_CHANNEL = {
  settings: 'cleanup:settings',
  saveSettings: 'cleanup:save-settings',
  scan: 'cleanup:scan',
  apply: 'cleanup:apply',
} as const

export interface CleanupApi {
  settings(): Promise<CleanupSettings>
  saveSettings(settings: CleanupSettings): Promise<CleanupSettings>
  scan(): Promise<CleanupPlan>
  /** Deletes only items that are not refused. Requires confirmToken === plan.scannedAt. */
  apply(confirmToken: number, ids: readonly string[]): Promise<CleanupApplyResult>
}

export function parseCleanupSettings(raw: unknown): CleanupSettings | string {
  if (typeof raw !== 'object' || raw === null) return 'Cleanup settings are missing.'
  const { maxAgeDays, autoMinBytes, autoEnabled, autoIntervalHours, worktreeRoots } = raw as Record<
    string,
    unknown
  >
  if (
    typeof maxAgeDays !== 'number' ||
    !Number.isInteger(maxAgeDays) ||
    maxAgeDays < 1 ||
    maxAgeDays > 3650
  ) {
    return 'Age must be a whole number of days between 1 and 3650.'
  }
  if (
    typeof autoMinBytes !== 'number' ||
    !Number.isFinite(autoMinBytes) ||
    autoMinBytes < 0 ||
    autoMinBytes > 1e15
  ) {
    return 'Size threshold must be a non-negative number of bytes.'
  }
  if (typeof autoEnabled !== 'boolean') return 'Auto-clean must be on or off.'
  if (
    typeof autoIntervalHours !== 'number' ||
    !Number.isInteger(autoIntervalHours) ||
    autoIntervalHours < 1 ||
    autoIntervalHours > 24 * 30
  ) {
    return 'Auto-clean interval must be a whole number of hours between 1 and 720.'
  }
  if (worktreeRoots !== undefined && !Array.isArray(worktreeRoots)) {
    return 'Worktree roots must be a list of paths.'
  }
  const roots = (worktreeRoots ?? []).map((value) =>
    typeof value === 'string' ? value.trim() : '',
  )
  if (roots.some((root) => root === '' || /[\0\n\r]/.test(root))) {
    return 'Each worktree root must be a non-empty path.'
  }
  if (
    roots.some((root) => !(root.startsWith('/') || root.startsWith('~/'))) ||
    roots.some((root) => root.length > 1024)
  ) {
    return 'Each worktree root must be absolute or start with ~/.'
  }
  return {
    maxAgeDays,
    autoMinBytes,
    autoEnabled,
    autoIntervalHours,
    worktreeRoots: roots,
  }
}
