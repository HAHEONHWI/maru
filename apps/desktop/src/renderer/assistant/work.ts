import type { RunState, RunStep, Subagent } from '../../shared/assistant'
import { colorSlot, formatDuration } from './format'
import type { IconName } from './icons'
import { presentStep } from './stepLabel'
import type { Work } from './timeline'

const SPAWN_TOOL = 'sessions_spawn'

const DOT_COUNT = 6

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

function stepSummary(step: RunStep): LiveStepSummary {
  const face = presentStep(step)
  return { icon: face.icon, label: face.label, detail: null, subagentSessionKey: null }
}

function runningSubagentSummary(work: Work): LiveStepSummary | null {
  const subagent = work.subagents.find((candidate) => candidate.state === 'running')
  if (!subagent) return null
  return {
    icon: 'subagents',
    label: subagent.label,
    detail: subagent.activity,
    subagentSessionKey: subagent.sessionKey,
  }
}

/** The step or subagent actually in progress. A finished step is not a live line. */
export function traceLiveStep(work: Work): LiveStepSummary | null {
  const runningStep = [...visibleSteps(work)].reverse().find((step) => step.status === 'running')
  if (runningStep) return stepSummary(runningStep)
  return runningSubagentSummary(work)
}

export function currentLiveStep(work: Work): LiveStepSummary | null {
  const live = traceLiveStep(work)
  if (live) return live
  const latestStep = visibleSteps(work).at(-1)
  if (work.state === 'running' && latestStep) return stepSummary(latestStep)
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

export function subagentColor(sessionKey: string): string {
  return `var(--dot-${colorSlot(sessionKey, DOT_COUNT)})`
}
