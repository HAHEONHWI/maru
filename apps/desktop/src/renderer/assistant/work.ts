import type { RunState, RunStep, StepStatus, Subagent } from '../../shared/assistant'
import { formatDuration } from './format'
import type { IconName } from './icons'
import type { Work } from './timeline'

type StepKind = 'shell' | 'web' | 'read' | 'edit' | 'memory' | 'spawn'

/** OpenClaw tool names by the kind of step they show as. Other tools show their own title. */
const TOOL_KINDS: Record<string, StepKind> = {
  exec: 'shell',
  bash: 'shell',
  process: 'shell',
  browser: 'web',
  web_fetch: 'web',
  web_search: 'web',
  read: 'read',
  write: 'edit',
  edit: 'edit',
  apply_patch: 'edit',
  memory_search: 'memory',
  memory_get: 'memory',
  sessions_spawn: 'spawn',
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

const KINDS: Record<StepKind, { icon: IconName; running: string; done(count: number): string }> = {
  shell: {
    icon: 'terminal',
    running: 'Running a shell command',
    done: (count) => `Ran ${plural(count, 'shell command')}`,
  },
  web: { icon: 'globe', running: 'Browsing the web', done: () => 'Browsed the web' },
  read: {
    icon: 'file',
    running: 'Reading files',
    done: (count) => `Read ${plural(count, 'file')}`,
  },
  edit: {
    icon: 'compose',
    running: 'Editing files',
    done: (count) => `Edited ${plural(count, 'file')}`,
  },
  memory: { icon: 'search', running: 'Searching memory', done: () => 'Searched memory' },
  spawn: {
    icon: 'subagents',
    running: 'Starting a subagent',
    done: (count) => `Started ${plural(count, 'subagent')}`,
  },
}

export type StepGroup = {
  key: string
  icon: IconName
  label: string
  status: StepStatus
  steps: RunStep[]
}

function groupStatus(steps: RunStep[]): StepStatus {
  if (steps.some((step) => step.status === 'running')) return 'running'
  return steps.some((step) => step.status === 'error') ? 'error' : 'done'
}

/**
 * Folds consecutive steps of the same kind into one row ("Ran 3 shell commands"). Spawn
 * steps drop out when the subagents they started have their own rows.
 */
export function groupSteps(work: Work): StepGroup[] {
  const groups: { kind: StepKind | null; steps: RunStep[] }[] = []
  for (const step of work.steps) {
    const kind = TOOL_KINDS[step.tool] ?? null
    if (kind === 'spawn' && work.subagents.length > 0) continue
    const last = groups.at(-1)
    if (kind && last?.kind === kind) last.steps.push(step)
    else groups.push({ kind, steps: [step] })
  }
  return groups.map(({ kind, steps }) => {
    const status = groupStatus(steps)
    const first = steps[0] as RunStep
    const style = kind ? KINDS[kind] : null
    return {
      key: first.id,
      icon: style?.icon ?? 'tool',
      label: style
        ? status === 'running'
          ? style.running
          : style.done(steps.length)
        : first.title,
      status,
      steps,
    }
  })
}

const HEADERS: Record<RunState, (duration: string) => string> = {
  running: (duration) => `Working for ${duration}`,
  done: (duration) => `Worked for ${duration}`,
  error: (duration) => `Failed after ${duration}`,
  aborted: (duration) => `Stopped after ${duration}`,
}

export function workLabel(work: Work, now: number): string {
  return HEADERS[work.state](formatDuration((work.endedAt ?? now) - work.startedAt))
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
