import type { TurnLoadingAssessment } from '../../shared/memory'
import type { LocalSystemEvent } from './conversationFeed'
import { memorySpeakUpEvent, type MemorySpeakUpCase } from './sysEvents'

const seen = new Set<string>()

function onceKey(agentId: string, speakUpCase: MemorySpeakUpCase, detail: string): string {
  return `${agentId}:${speakUpCase}:${detail}`
}

/** Emit at most once per case+detail until the process restarts (spec 0020). */
export function speakUpOnce(
  agentId: string,
  speakUpCase: MemorySpeakUpCase,
  detail: string,
  label: string,
  rawText: string,
  actions: { id: string; label: string }[],
  at = Date.now(),
): LocalSystemEvent | null {
  const key = onceKey(agentId, speakUpCase, detail)
  if (seen.has(key)) return null
  seen.add(key)
  return {
    id: `speak-${key}-${at}`,
    agentId,
    at,
    event: memorySpeakUpEvent(speakUpCase, label, rawText, actions),
  }
}

/** @internal tests */
export function resetSpeakUpSeen(): void {
  seen.clear()
}

export function speakUpForBudget(
  agentId: string,
  assessment: TurnLoadingAssessment,
  at = Date.now(),
): LocalSystemEvent | null {
  if (!assessment.warn && !assessment.exceedsBudget) return null
  const detail = assessment.exceedsBudget ? 'over' : 'warn'
  return speakUpOnce(
    agentId,
    'budget',
    detail,
    assessment.exceedsBudget
      ? 'Memory loading is over budget'
      : 'Memory loading is near the budget',
    assessment.warnings.join(' ') ||
      `Per-turn loading is at ${Math.round(assessment.ratio * 100)}% of budget.`,
    [
      { id: 'move-episodic', label: 'Move oldest to episodic' },
      { id: 'open-memory', label: 'Open Memory' },
      { id: 'dismiss', label: 'Dismiss' },
    ],
    at,
  )
}

export function speakUpForCleanupAsk(
  agentId: string,
  reason: string,
  at = Date.now(),
): LocalSystemEvent | null {
  return speakUpOnce(
    agentId,
    'cleanup-approval',
    reason.slice(0, 80),
    'Cleanup needs your OK',
    reason,
    [
      { id: 'review-cleanup', label: 'Review cleanup' },
      { id: 'allow-once', label: 'Allow once' },
      { id: 'dismiss', label: 'Dismiss' },
    ],
    at,
  )
}

export function speakUpForContradiction(
  agentId: string,
  summary: string,
  at = Date.now(),
): LocalSystemEvent | null {
  return speakUpOnce(
    agentId,
    'contradiction',
    summary.slice(0, 80),
    'New fact may replace an existing one',
    summary,
    [
      { id: 'replace', label: 'Replace' },
      { id: 'keep-both', label: 'Keep both' },
      { id: 'dismiss', label: 'Dismiss' },
    ],
    at,
  )
}

export function speakUpForUnsaved(
  agentId: string,
  summary: string,
  at = Date.now(),
): LocalSystemEvent | null {
  return speakUpOnce(
    agentId,
    'unsaved',
    summary.slice(0, 80),
    'Save this to Facts?',
    summary,
    [
      { id: 'save-facts', label: 'Save to Facts' },
      { id: 'dismiss', label: 'Dismiss' },
    ],
    at,
  )
}

export function speakUpForSitePath(
  agentId: string,
  path: string,
  at = Date.now(),
): LocalSystemEvent | null {
  return speakUpOnce(
    agentId,
    'site-path',
    path,
    'New working path on a site',
    `Save site memory for ${path}?`,
    [
      { id: 'save-site', label: 'Save site memory' },
      { id: 'dismiss', label: 'Dismiss' },
    ],
    at,
  )
}
