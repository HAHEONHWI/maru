/**
 * Per-bot memory / artifacts folder map (spec 0020).
 * Canonical OpenClaw paths stay the write targets for bootstrap injection.
 */

export type MemoryType =
  | 'profile'
  | 'facts'
  | 'episodic'
  | 'site'
  | 'work'
  | 'artifacts-code'
  | 'artifacts-logs'
  | 'artifacts-cache'
  | 'history'
  | 'shared'

/** Soft caps and the per-turn injection budget (characters). */
export const MEMORY_TURN_BUDGET_CHARS = 20_000
export const MEMORY_PROFILE_SOFT_CAP_CHARS = 4_000
export const MEMORY_FACTS_SOFT_CAP_CHARS = 12_000
/** Warn (and speak up) when injected material crosses this share of the budget. */
export const MEMORY_BUDGET_WARN_RATIO = 0.8

export const MEMORY_CANONICAL = {
  profile: 'USER.md',
  facts: 'MEMORY.md',
  history: 'memory/history.log',
} as const

export const MEMORY_TARGET = {
  profile: 'memory/profile.md',
  facts: 'memory/facts.md',
  history: 'memory/history.log',
  sitesDir: 'memory/sites',
  episodicDir: 'memory/episodic',
  workDir: 'work',
  artifactsCode: 'artifacts/code',
  artifactsLogs: 'artifacts/logs',
  artifactsCache: 'artifacts/cache',
  sharedDir: 'shared',
} as const

const EPISODIC_FLAT = /^memory\/(\d{4}-\d{2}-\d{2})(?:-[^.]+)?\.md$/
const EPISODIC_NESTED = /^memory\/episodic\/(\d{4}-\d{2}-\d{2})(?:-[^.]+)?\.md$/
const SITE_PATH = /^memory\/sites\/([^/]+)\.md$/
const WORK_PATH = /^work\/([^/]+)\/(brief|decisions|result-\d{8})\.md$/
const ARTIFACT_CODE = /^artifacts\/code\/(.+)$/
const ARTIFACT_LOGS = /^artifacts\/logs\/(.+)$/
const ARTIFACT_CACHE = /^artifacts\/cache\/(.+)$/
const SHARED_PATH = /^shared\/(.+)$/

export type MemoryPathKind =
  | { readonly type: 'profile'; readonly canonical: true }
  | { readonly type: 'profile'; readonly canonical: false }
  | { readonly type: 'facts'; readonly canonical: true }
  | { readonly type: 'facts'; readonly canonical: false }
  | { readonly type: 'episodic'; readonly date: string; readonly nested: boolean }
  | { readonly type: 'site'; readonly id: string }
  | { readonly type: 'work'; readonly task: string; readonly file: string }
  | { readonly type: 'artifacts-code'; readonly relative: string }
  | { readonly type: 'artifacts-logs'; readonly relative: string }
  | { readonly type: 'artifacts-cache'; readonly relative: string }
  | { readonly type: 'history' }
  | { readonly type: 'shared'; readonly relative: string }

/** Classify a workspace-relative path into a Maru memory type. */
export function classifyMemoryPath(name: string): MemoryPathKind | null {
  if (name === MEMORY_CANONICAL.profile) return { type: 'profile', canonical: true }
  if (name === MEMORY_TARGET.profile) return { type: 'profile', canonical: false }
  if (name === MEMORY_CANONICAL.facts) return { type: 'facts', canonical: true }
  if (name === MEMORY_TARGET.facts) return { type: 'facts', canonical: false }
  if (name === MEMORY_CANONICAL.history) return { type: 'history' }

  const episodicNested = EPISODIC_NESTED.exec(name)
  const nestedDate = episodicNested?.[1]
  if (nestedDate) {
    return { type: 'episodic', date: nestedDate, nested: true }
  }
  const episodicFlat = EPISODIC_FLAT.exec(name)
  const flatDate = episodicFlat?.[1]
  if (flatDate) {
    return { type: 'episodic', date: flatDate, nested: false }
  }

  const site = SITE_PATH.exec(name)
  const siteId = site?.[1]
  if (siteId) return { type: 'site', id: siteId }

  const work = WORK_PATH.exec(name)
  const workTask = work?.[1]
  const workFile = work?.[2]
  if (workTask && workFile) return { type: 'work', task: workTask, file: workFile }

  const code = ARTIFACT_CODE.exec(name)
  const codeRelative = code?.[1]
  if (codeRelative) return { type: 'artifacts-code', relative: codeRelative }
  const logs = ARTIFACT_LOGS.exec(name)
  const logsRelative = logs?.[1]
  if (logsRelative) return { type: 'artifacts-logs', relative: logsRelative }
  const cache = ARTIFACT_CACHE.exec(name)
  const cacheRelative = cache?.[1]
  if (cacheRelative) return { type: 'artifacts-cache', relative: cacheRelative }

  const shared = SHARED_PATH.exec(name)
  const sharedRelative = shared?.[1]
  if (sharedRelative) return { type: 'shared', relative: sharedRelative }

  return null
}

export function memoryTypeOfPath(name: string): MemoryType | null {
  return classifyMemoryPath(name)?.type ?? null
}

/** Preferred OpenClaw write path for a type (bootstrap-safe). */
export function canonicalPathForType(type: MemoryType, detail?: string): string | null {
  switch (type) {
    case 'profile':
      return MEMORY_CANONICAL.profile
    case 'facts':
      return MEMORY_CANONICAL.facts
    case 'episodic':
      return detail ? `memory/${detail}.md` : null
    case 'history':
      return MEMORY_CANONICAL.history
    case 'site':
      return detail ? `${MEMORY_TARGET.sitesDir}/${detail}.md` : null
    case 'work':
      return detail ?? null
    case 'artifacts-code':
      return detail ? `${MEMORY_TARGET.artifactsCode}/${detail}` : null
    case 'artifacts-logs':
      return detail ? `${MEMORY_TARGET.artifactsLogs}/${detail}` : null
    case 'artifacts-cache':
      return detail ? `${MEMORY_TARGET.artifactsCache}/${detail}` : null
    case 'shared':
      return detail ? `${MEMORY_TARGET.sharedDir}/${detail}` : null
    default:
      return null
  }
}

/** Target layout path when the Gateway allowlist expands. */
export function targetPathForType(type: MemoryType, detail?: string): string | null {
  switch (type) {
    case 'profile':
      return MEMORY_TARGET.profile
    case 'facts':
      return MEMORY_TARGET.facts
    case 'episodic':
      return detail ? `${MEMORY_TARGET.episodicDir}/${detail}.md` : null
    case 'history':
      return MEMORY_TARGET.history
    default:
      return canonicalPathForType(type, detail)
  }
}

export type TurnLoadingPart = {
  readonly name: string
  readonly content: string
}

export type TurnLoadingAssessment = {
  readonly totalChars: number
  readonly budgetChars: number
  readonly ratio: number
  readonly warn: boolean
  /** True when Maru would have to cut to stay in budget — never silent. */
  readonly exceedsBudget: boolean
  readonly warnings: readonly string[]
  readonly parts: readonly {
    readonly name: string
    readonly chars: number
    readonly softCap: number | null
    readonly overSoftCap: boolean
  }[]
}

/**
 * Score profile + facts + optional active-task brief/decisions against the
 * per-turn budget. Never truncates; callers must warn or ask the user.
 */
export function assessTurnLoading(parts: {
  readonly profile: TurnLoadingPart
  readonly facts: TurnLoadingPart
  readonly brief?: TurnLoadingPart | null
  readonly decisions?: TurnLoadingPart | null
}): TurnLoadingAssessment {
  const rows: {
    name: string
    content: string
    softCap: number | null
  }[] = [
    {
      name: parts.profile.name,
      content: parts.profile.content,
      softCap: MEMORY_PROFILE_SOFT_CAP_CHARS,
    },
    { name: parts.facts.name, content: parts.facts.content, softCap: MEMORY_FACTS_SOFT_CAP_CHARS },
  ]
  if (parts.brief)
    rows.push({ name: parts.brief.name, content: parts.brief.content, softCap: null })
  if (parts.decisions) {
    rows.push({ name: parts.decisions.name, content: parts.decisions.content, softCap: null })
  }

  const scored = rows.map((row) => {
    const chars = row.content.length
    const overSoftCap = row.softCap !== null && chars > row.softCap
    return { name: row.name, chars, softCap: row.softCap, overSoftCap }
  })
  const totalChars = scored.reduce((sum, row) => sum + row.chars, 0)
  const ratio = totalChars / MEMORY_TURN_BUDGET_CHARS
  const exceedsBudget = totalChars > MEMORY_TURN_BUDGET_CHARS
  const warn = ratio >= MEMORY_BUDGET_WARN_RATIO
  const warnings: string[] = []
  if (warn && !exceedsBudget) {
    warnings.push(
      `Per-turn memory loading is at ${Math.round(ratio * 100)}% of the ${MEMORY_TURN_BUDGET_CHARS} character budget.`,
    )
  }
  if (exceedsBudget) {
    warnings.push(
      `Per-turn memory loading needs ${totalChars} characters; the budget is ${MEMORY_TURN_BUDGET_CHARS}. Maru will not silently truncate.`,
    )
  }
  for (const row of scored) {
    if (row.overSoftCap && row.softCap !== null) {
      warnings.push(`${row.name} is ${row.chars} characters (soft cap ${row.softCap}).`)
    }
  }
  return {
    totalChars,
    budgetChars: MEMORY_TURN_BUDGET_CHARS,
    ratio,
    warn,
    exceedsBudget,
    warnings,
    parts: scored,
  }
}

export type MigrationPlanItem = {
  readonly type: 'profile' | 'facts' | 'episodic'
  readonly from: string
  readonly to: string
  /** Copy only when the target is missing and source has content. */
  readonly action: 'copy-if-missing'
}

/** Non-destructive migration steps from legacy OpenClaw files to the target layout. */
export function planMemoryMigration(listedNames: readonly string[]): MigrationPlanItem[] {
  const set = new Set(listedNames)
  const plan: MigrationPlanItem[] = []

  const hasProfile = set.has(MEMORY_CANONICAL.profile)
  const hasProfileTarget = set.has(MEMORY_TARGET.profile)
  if (hasProfile && !hasProfileTarget) {
    plan.push({
      type: 'profile',
      from: MEMORY_CANONICAL.profile,
      to: MEMORY_TARGET.profile,
      action: 'copy-if-missing',
    })
  }

  const hasFacts = set.has(MEMORY_CANONICAL.facts)
  const hasFactsTarget = set.has(MEMORY_TARGET.facts)
  if (hasFacts && !hasFactsTarget) {
    plan.push({
      type: 'facts',
      from: MEMORY_CANONICAL.facts,
      to: MEMORY_TARGET.facts,
      action: 'copy-if-missing',
    })
  }

  for (const name of listedNames) {
    const kind = classifyMemoryPath(name)
    if (!kind || kind.type !== 'episodic' || kind.nested) continue
    const target = `${MEMORY_TARGET.episodicDir}/${kind.date}.md`
    if (set.has(target)) continue
    plan.push({ type: 'episodic', from: name, to: target, action: 'copy-if-missing' })
  }

  return plan
}

export type GatewayMemoryGap = 'allowlist' | 'no-delete' | 'no-tree-list' | 'history-local-only'

/** Types that today's agents.files.* allowlist is expected to serve. */
export function typeReachableViaAgentsFiles(type: MemoryType): boolean {
  return type === 'profile' || type === 'facts' || type === 'episodic'
}

export function gapForUnreachableType(type: MemoryType): GatewayMemoryGap {
  if (type === 'history') return 'history-local-only'
  return 'allowlist'
}
