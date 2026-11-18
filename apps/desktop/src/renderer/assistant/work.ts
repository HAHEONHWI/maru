import type { RunState, RunStep, Subagent } from '../../shared/assistant'
import { colorSlot, formatDuration } from './format'
import type { IconName } from './icons'
import type { Work } from './timeline'

/** Icons for OpenClaw tool names. Other tools get the generic tool icon. */
const TOOL_ICONS: Record<string, IconName> = {
  exec: 'terminal',
  bash: 'terminal',
  process: 'terminal',
  browser: 'globe',
  web_fetch: 'globe',
  web_search: 'globe',
  read: 'file',
  write: 'compose',
  edit: 'compose',
  apply_patch: 'compose',
  memory_search: 'search',
  memory_get: 'search',
  sessions_spawn: 'subagents',
  worker: 'subagents',
  sessions_yield: 'clock',
}

const SPAWN_TOOL = 'sessions_spawn'

const DOT_COUNT = 6

export function stepIcon(tool: string): IconName {
  return TOOL_ICONS[tool] ?? 'tool'
}

/** Spawn steps drop out when the subagents they started have their own rows. */
export function visibleSteps(work: Work): RunStep[] {
  if (work.subagents.length === 0) return work.steps
  return work.steps.filter((step) => step.tool !== SPAWN_TOOL)
}

export type LiveStepSummary = {
  icon: IconName
  label: string
  detail: string | null
  subagentSessionKey: string | null
}

/**
 * Single live line shown while a turn or its subagent is running:
 * prefers the active tool step, then an active subagent, then the latest step.
 */
export function currentLiveStep(work: Work): LiveStepSummary | null {
  const steps = visibleSteps(work)
  const runningStep = [...steps].reverse().find((step) => step.status === 'running')
  if (runningStep) {
    return {
      icon: stepIcon(runningStep.tool),
      label: runningStep.title,
      detail: null,
      subagentSessionKey: null,
    }
  }
  const runningSubagent = work.subagents.find((subagent) => subagent.state === 'running')
  if (runningSubagent) {
    return {
      icon: 'subagents',
      label: runningSubagent.label,
      detail: runningSubagent.activity,
      subagentSessionKey: runningSubagent.sessionKey,
    }
  }
  const latestStep = steps.at(-1)
  if (work.state === 'running' && latestStep) {
    return {
      icon: stepIcon(latestStep.tool),
      label: latestStep.title,
      detail: null,
      subagentSessionKey: null,
    }
  }
  return null
}

const HEADERS: Record<RunState, (duration: string) => string> = {
  running: (duration) => `Working for ${duration}`,
  done: (duration) => `Worked for ${duration}`,
  error: (duration) => `Failed after ${duration}`,
  aborted: (duration) => `Stopped after ${duration}`,
}

const UNTIMED_HEADERS: Record<RunState, string> = {
  running: 'Working',
  done: 'Worked',
  error: 'Failed',
  aborted: 'Stopped',
}

export function workLabel(work: Work, now: number): string {
  if (work.untimed) return UNTIMED_HEADERS[work.state]
  return HEADERS[work.state](formatDuration((work.endedAt ?? now) - work.startedAt))
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

export function subagentCountLabel(count: number): string {
  return plural(count, 'subagent')
}

export function subagentGroupLabel(subagents: Subagent[]): string {
  const total = subagents.length
  const running = subagents.filter((subagent) => subagent.state === 'running').length
  if (running === 0) return subagentCountLabel(total)
  if (running === total) return `Running ${subagentCountLabel(total)}`
  return `Running ${running} of ${subagentCountLabel(total)}`
}

export function subagentElapsed(subagent: Subagent, now: number): string {
  const elapsed = (subagent.endedAt ?? now) - subagent.startedAt
  return subagent.state !== 'running' && elapsed <= 0 ? '' : formatDuration(elapsed)
}

/** A stable color per subagent, so its dot matches in the trace and the rail. */
export function subagentColor(sessionKey: string): string {
  return `var(--dot-${colorSlot(sessionKey, DOT_COUNT)})`
}
